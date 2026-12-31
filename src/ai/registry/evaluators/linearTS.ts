/**
 * Linear Thompson Sampling evaluator (living-ecosystem-engine task 2.3; encounter director, Req 14.4, 14.6).
 *
 * One Bayesian linear regression per arm (intent): reward ≈ θ_aᵀx + noise,
 * with θ_a ~ N(μ_a, Σ_a) and known noise variance σ². The artifact holds the
 * priors fitted offline. A run gets its own posterior from `createPosterior()`
 * and updates it online; nothing carries over to the next run (Req 14.6).
 *
 * - `evaluate(x, out)` writes the prior mean score μ_aᵀx per arm.
 * - `posterior.sampleTheta(arm, rng, out)` draws θ_a = μ_a + L_a z with Σ_a = L_a L_aᵀ (Cholesky).
 * - `posterior.sampleScores(x, rng, out)` draws one Thompson score per arm.
 *   Because θ_a ~ N(μ_a, Σ_a), the score θ_aᵀx is exactly N(μ_aᵀx, xᵀΣ_a x), so
 *   it draws that scalar directly: one normal per arm instead of `dim`, and no
 *   Cholesky needed per decision. The choice distribution is the same.
 * - `posterior.update(arm, x, reward)` is the conjugate update in covariance
 *   form (Sherman–Morrison), O(dim²):
 *     s = Σx, q = σ² + xᵀs, μ ← μ + s·(r − μᵀx)/q, Σ ← Σ − s sᵀ/q
 *
 * Randomness comes only from the passed RNG (the run's `ai` stream); normals
 * use Box–Muller with two uniforms each and no cached spare, so the number of
 * draws per call is fixed. No allocation after `createPosterior()`.
 */
import type { ArtifactManifest } from '../../contracts';
import type { Evaluator, EvaluatorFactory } from '../types';
import { expectLength, fail, toF64 } from './common';

interface LinearTsPayload {
  kind: 'linear-ts';
  dim: number;
  arms: string[];
  priors: { mean: number[]; cov: number[] }[];
  noiseVar: number;
}

/** Uniform [0, 1) source, e.g. the run's SeededRNG `ai` stream. */
export interface UniformSource {
  next(): number;
}

/** A per-run posterior over every arm, starting at the artifact's priors. */
export interface LinearTsPosterior {
  readonly dim: number;
  readonly armCount: number;
  /** Number of `update` calls since creation or the last `reset`. */
  readonly updates: number;
  /** Back to the priors. */
  reset(): void;
  /** Posterior mean score μ_aᵀx per arm. */
  meanScores(x: Float32Array, out: Float32Array): void;
  /** One Thompson score per arm, θ_aᵀx with θ_a drawn from the posterior. Uses 2 uniforms per arm. */
  sampleScores(x: Float32Array, rng: UniformSource, out: Float32Array): void;
  /** Draws θ_a for one arm (`dim` values). Uses 2·dim uniforms. */
  sampleTheta(arm: number, rng: UniformSource, out: Float32Array): void;
  /** Conjugate update of one arm after observing `reward` in context `x`. */
  update(arm: number, x: Float32Array, reward: number): void;
  /** Copies arm `arm`'s posterior mean (`dim`) and covariance (`dim²`, row-major) out, for debugging and tests. */
  read(arm: number, mean: Float64Array, cov: Float64Array): void;
}

export interface LinearTsEvaluator extends Evaluator {
  readonly kind: 'linear-ts';
  readonly arms: readonly string[];
  readonly dim: number;
  readonly noiseVar: number;
  /** Allocates a fresh posterior (call at run start, not per step). */
  createPosterior(): LinearTsPosterior;
}

export function isLinearTs(ev: Evaluator | null | undefined): ev is LinearTsEvaluator {
  return !!ev && ev.kind === 'linear-ts' && typeof (ev as LinearTsEvaluator).createPosterior === 'function';
}

/**
 * In-place lower Cholesky of the d×d row-major block of `a` at `offset`,
 * written to `l` at the same offset (upper part zeroed). Returns false when
 * the matrix is not positive definite.
 */
export function choleskyInto(a: Float64Array, l: Float64Array, d: number, offset = 0): boolean {
  for (let i = 0; i < d; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = a[offset + i * d + j];
      for (let k = 0; k < j; k++) sum -= l[offset + i * d + k] * l[offset + j * d + k];
      if (i === j) {
        if (!(sum > 0)) return false;
        l[offset + i * d + i] = Math.sqrt(sum);
      } else {
        l[offset + i * d + j] = sum / l[offset + j * d + j];
      }
    }
    for (let j = i + 1; j < d; j++) l[offset + i * d + j] = 0;
  }
  return true;
}

/** Standard normal from two uniforms (Box–Muller). `1 − u` keeps the log argument in (0, 1]. */
function normal(rng: UniformSource): number {
  const u1 = 1 - rng.next();
  const u2 = rng.next();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

const SYMMETRY_TOLERANCE = 1e-9;

export const linearTsFactory: EvaluatorFactory = (raw, manifest: ArtifactManifest) => {
  const p = raw as LinearTsPayload;
  const d = p.dim;
  const A = p.arms.length;
  if (!Number.isInteger(d) || d < 1) fail('linear-ts dim must be a positive integer');
  if (A < 1) fail('linear-ts has no arms');
  if (new Set(p.arms).size !== A) fail('linear-ts arm ids must be unique');
  expectLength('linear-ts priors', p.priors, A);
  if (!(p.noiseVar > 0) || !Number.isFinite(p.noiseVar)) fail('linear-ts noiseVar must be > 0');
  if (manifest.outputs.length === A && manifest.outputs.some((o, i) => o !== p.arms[i])) {
    fail(`linear-ts arms [${p.arms.join(', ')}] differ from manifest outputs [${manifest.outputs.join(', ')}]`);
  }

  const priorMean = new Float64Array(A * d);
  const priorCov = new Float64Array(A * d * d);
  const priorChol = new Float64Array(A * d * d);
  p.priors.forEach((prior, a) => {
    const where = `linear-ts prior ${a} (${p.arms[a]})`;
    expectLength(`${where} mean`, prior.mean, d);
    expectLength(`${where} cov`, prior.cov, d * d);
    priorMean.set(toF64(`${where} mean`, prior.mean), a * d);
    const cov = toF64(`${where} cov`, prior.cov);
    for (let i = 0; i < d; i++) {
      for (let j = i + 1; j < d; j++) {
        const x = cov[i * d + j];
        const y = cov[j * d + i];
        if (Math.abs(x - y) > SYMMETRY_TOLERANCE * Math.max(1, Math.abs(x), Math.abs(y))) {
          fail(`${where} cov is not symmetric at [${i}][${j}]`);
        }
      }
    }
    priorCov.set(cov, a * d * d);
    if (!choleskyInto(priorCov, priorChol, d, a * d * d)) fail(`${where} cov is not positive definite`);
  });

  const noiseVar = p.noiseVar;
  const arms = Object.freeze([...p.arms]);
  // Worst per-decision work: sampleScores over all arms plus one update.
  const costOps = A * (d * d + 2 * d + 12) + (3 * d * d + 4 * d);

  const createPosterior = (): LinearTsPosterior => {
    const mean = new Float64Array(priorMean);
    const cov = new Float64Array(priorCov);
    const chol = new Float64Array(priorChol);
    const cholDirty = new Uint8Array(A);
    const s = new Float64Array(d);
    const z = new Float64Array(d);
    const covScratch = new Float64Array(d * d);
    const cholScratch = new Float64Array(d * d);
    let updates = 0;

    const quad = (a: number, x: Float32Array): number => {
      // xᵀ Σ_a x
      const o = a * d * d;
      let q = 0;
      for (let i = 0; i < d; i++) {
        let row = 0;
        for (let j = 0; j < d; j++) row += cov[o + i * d + j] * x[j];
        q += x[i] * row;
      }
      return q;
    };

    const post: LinearTsPosterior = {
      dim: d,
      armCount: A,
      get updates() {
        return updates;
      },
      reset() {
        mean.set(priorMean);
        cov.set(priorCov);
        chol.set(priorChol);
        cholDirty.fill(0);
        updates = 0;
      },
      meanScores(x, out) {
        for (let a = 0; a < A; a++) {
          let m = 0;
          for (let j = 0; j < d; j++) m += mean[a * d + j] * x[j];
          out[a] = m;
        }
      },
      sampleScores(x, rng, out) {
        for (let a = 0; a < A; a++) {
          let m = 0;
          for (let j = 0; j < d; j++) m += mean[a * d + j] * x[j];
          const v = quad(a, x);
          const zN = normal(rng);
          out[a] = m + (v > 0 ? Math.sqrt(v) : 0) * zN;
        }
      },
      sampleTheta(arm, rng, out) {
        if (!(arm >= 0 && arm < A)) throw new RangeError(`linear-ts arm ${arm} outside 0..${A - 1}`);
        const o = arm * d * d;
        if (cholDirty[arm]) {
          // Factor into scratch first: rounding can make a long-updated
          // covariance lose definiteness, and then the last good factor is kept.
          for (let i = 0; i < d * d; i++) covScratch[i] = cov[o + i];
          if (choleskyInto(covScratch, cholScratch, d)) {
            for (let i = 0; i < d * d; i++) chol[o + i] = cholScratch[i];
          }
          cholDirty[arm] = 0;
        }
        for (let i = 0; i < d; i++) z[i] = normal(rng);
        for (let i = 0; i < d; i++) {
          let v = mean[arm * d + i];
          for (let k = 0; k <= i; k++) v += chol[o + i * d + k] * z[k];
          out[i] = v;
        }
      },
      update(arm, x, reward) {
        if (!(arm >= 0 && arm < A)) throw new RangeError(`linear-ts arm ${arm} outside 0..${A - 1}`);
        if (!Number.isFinite(reward)) return;
        const o = arm * d * d;
        const mo = arm * d;
        let q = noiseVar;
        let pred = 0;
        for (let i = 0; i < d; i++) {
          let row = 0;
          for (let j = 0; j < d; j++) row += cov[o + i * d + j] * x[j];
          s[i] = row;
          q += x[i] * row;
          pred += mean[mo + i] * x[i];
        }
        if (!(q > 0) || !Number.isFinite(q)) return;
        const gain = (reward - pred) / q;
        for (let i = 0; i < d; i++) mean[mo + i] += s[i] * gain;
        const invQ = 1 / q;
        // Symmetric rank-1 downdate; write both halves from the same value to stay symmetric.
        for (let i = 0; i < d; i++) {
          for (let j = i; j < d; j++) {
            const v = cov[o + i * d + j] - s[i] * s[j] * invQ;
            cov[o + i * d + j] = v;
            cov[o + j * d + i] = v;
          }
        }
        cholDirty[arm] = 1;
        updates++;
      },
      read(arm, outMean, outCov) {
        for (let i = 0; i < d; i++) outMean[i] = mean[arm * d + i];
        for (let i = 0; i < d * d; i++) outCov[i] = cov[arm * d * d + i];
      },
    };
    return post;
  };

  const ev: LinearTsEvaluator = {
    kind: 'linear-ts',
    inputSize: d,
    outputSize: A,
    costOps,
    arms,
    dim: d,
    noiseVar,
    createPosterior,
    evaluate(input, out) {
      for (let a = 0; a < A; a++) {
        let m = 0;
        for (let j = 0; j < d; j++) m += priorMean[a * d + j] * input[j];
        out[a] = m;
      }
    },
  };
  return ev;
};
