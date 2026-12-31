/**
 * Evaluators (living-ecosystem-engine task 2.3, Req 2.2, 2.4).
 *
 * Reference values come from tests/fixtures/mlee/models/expected.json, which
 * make_fixtures.py computes with numpy and torch independently of this code.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ArtifactManifest, ModelKind } from '../../../src/ai/contracts';
import { MODEL_KINDS } from '../../../src/ai/contracts';
import { ModelRegistry } from '../../../src/ai/registry/ModelRegistry';
import { DEFAULT_FACTORIES, isLinearTs, maskedArgmax, PayloadShapeError } from '../../../src/ai/registry/evaluators';
import { choleskyInto, type LinearTsEvaluator } from '../../../src/ai/registry/evaluators/linearTS';
import type { Evaluator } from '../../../src/ai/registry/types';
import { MLEE } from '../../../src/data/mlee';
import { SeededRNG } from '../../../src/sim/rng/SeededRNG';
import { FsArtifactSource } from '../../../headless/FsArtifactSource';

const ROOT = 'tests/fixtures/mlee/models';

interface Case {
  input: number[];
  output: number[];
}
interface Expected {
  models: Record<
    ModelKind,
    {
      modelId: string;
      costOps: number;
      cases: Case[];
      updates?: { arm: number; x: number[]; reward: number }[];
      posterior?: { mean: number[]; cov: number[] }[];
    }
  >;
}
const EXPECTED = JSON.parse(readFileSync(join(ROOT, 'expected.json'), 'utf8')) as Expected;

function fixture(kind: ModelKind): { manifest: ArtifactManifest; payload: Record<string, unknown> } {
  return {
    manifest: JSON.parse(readFileSync(join(ROOT, kind, 'manifest.json'), 'utf8')) as ArtifactManifest,
    payload: JSON.parse(readFileSync(join(ROOT, kind, 'payload.json'), 'utf8')) as Record<string, unknown>,
  };
}

function build(kind: ModelKind, patch: Record<string, unknown> = {}): Evaluator {
  const f = fixture(kind);
  return DEFAULT_FACTORIES[kind]({ ...f.payload, ...patch }, f.manifest);
}

/** Minimal manifest for payloads built inside a test. */
function manifestFor(kind: ModelKind, inputs: number, outputs: string[]): ArtifactManifest {
  return {
    modelId: 'inline',
    version: '1.0.0',
    kind,
    featureSchema: { name: 'inline', version: 1, fields: Array.from({ length: inputs }, (_, i) => `f${i}`) },
    outputs,
    minGameVersion: '1.0.0',
    sha256: '0'.repeat(64),
    costOps: 0,
    trainedOn: { dataset: 'inline', commit: 'inline' },
    metrics: {},
  };
}

function run(ev: Evaluator, input: number[]): number[] {
  const out = new Float32Array(ev.outputSize);
  ev.evaluate(Float32Array.from(input), out);
  return Array.from(out);
}

function expectClose(actual: number[], expected: number[], tol = 1e-6): void {
  expect(actual.length).toBe(expected.length);
  actual.forEach((a, i) => expect(Math.abs(a - expected[i])).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(expected[i]))));
}

const shapeError = (fn: () => unknown, message: RegExp) => {
  expect(fn).toThrow(PayloadShapeError);
  expect(fn).toThrow(message);
};

describe('evaluators match the numpy/torch reference outputs', () => {
  for (const kind of MODEL_KINDS) {
    it(`${kind}`, () => {
      const ev = build(kind);
      const ref = EXPECTED.models[kind];
      const { manifest } = fixture(kind);
      expect(ev.kind).toBe(kind);
      expect(ev.inputSize).toBe(manifest.featureSchema.fields.length);
      expect(ev.outputSize).toBe(manifest.outputs.length);
      expect(ev.costOps).toBe(ref.costOps);
      expect(ev.costOps).toBe(manifest.costOps);
      for (const c of ref.cases) expectClose(run(ev, c.input), c.output);
    });
  }

  it('DEFAULT_FACTORIES covers every model kind', () => {
    expect(Object.keys(DEFAULT_FACTORIES).sort()).toEqual([...MODEL_KINDS].sort());
  });
});

describe('registry loads every fixture end to end', () => {
  const features = MODEL_KINDS.map((k) => fixture(k).manifest.featureSchema);

  it('all six load and evaluate like the reference', async () => {
    const reg = new ModelRegistry({ source: new FsArtifactSource(ROOT), gameVersion: '1.0.19', features, factories: DEFAULT_FACTORIES });
    const report = await reg.load('fixtures');
    expect(report.setProblem).toBeNull();
    const byId = (a: string[], b: string[]) => a[0].localeCompare(b[0]);
    expect(report.entries.map((e) => [e.modelId, e.status]).sort(byId)).toEqual(MODEL_KINDS.map((k) => [`fx-${k}`, 'ok']).sort(byId));
    for (const kind of MODEL_KINDS) {
      const ev = reg.get(`fx-${kind}`);
      expect(ev).toBeTruthy();
      for (const c of EXPECTED.models[kind].cases) expectClose(run(ev!, c.input), c.output);
    }
  });

  it('a timed registry keeps the linear-ts extras reachable', async () => {
    let t = 0;
    const reg = new ModelRegistry({
      source: new FsArtifactSource(ROOT),
      gameVersion: '1.0.19',
      features,
      factories: DEFAULT_FACTORIES,
      clock: () => (t += 0.001),
    });
    await reg.load('fixtures');
    const ev = reg.get('fx-linear-ts');
    expect(isLinearTs(ev)).toBe(true);
    const post = (ev as LinearTsEvaluator).createPosterior();
    expect(post.armCount).toBe(5);
    expect(isLinearTs(reg.get('fx-mlp'))).toBe(false);
  });
});

describe('gmm', () => {
  // d = 1, two unit-variance components at 0 and 2 with equal weights.
  const payload = (patch: Record<string, unknown> = {}) => ({
    kind: 'gmm',
    formatVersion: 1,
    covarianceType: 'diag',
    weights: [0.5, 0.5],
    means: [[0], [2]],
    precisionsCholesky: [[1], [1]],
    ...patch,
  });
  const m = manifestFor('gmm', 1, ['a', 'b']);

  it('diag: hand-computed memberships', () => {
    const ev = DEFAULT_FACTORIES.gmm(payload(), m);
    expectClose(run(ev, [1]), [0.5, 0.5]);
    // log-ratio at x = 0 is ½·(2² − 0²) = 2
    const p = 1 / (1 + Math.exp(-2));
    expectClose(run(ev, [0]), [p, 1 - p]);
    expect(ev.costOps).toBe(2 * 3 + 6);
  });

  it('diag: a narrower component wins far from both means', () => {
    // σ = 0.5 at 0 (precision Cholesky 2) vs σ = 1 at 2; at x = 2 the wide one dominates.
    const ev = DEFAULT_FACTORIES.gmm(payload({ precisionsCholesky: [[2], [1]] }), m);
    const [a, b] = run(ev, [2]);
    // log N(2|0,0.25) − log N(2|2,1) = log 2 − 8
    const r = Math.exp(Math.log(2) - 8);
    expectClose([a, b], [r / (1 + r), 1 / (1 + r)]);
  });

  it('rejects inconsistent payloads', () => {
    shapeError(() => DEFAULT_FACTORIES.gmm(payload({ weights: [0.5, 0.4] }), m), /sum to/);
    shapeError(() => DEFAULT_FACTORIES.gmm(payload({ weights: [1, 0] }), m), /weights\[1\] must be > 0/);
    shapeError(() => DEFAULT_FACTORIES.gmm(payload({ means: [[0], [2, 1]] }), m), /has 2 values, expected 1/);
    shapeError(() => DEFAULT_FACTORIES.gmm(payload({ precisionsCholesky: [[1]] }), m), /expected 2/);
    shapeError(() => DEFAULT_FACTORIES.gmm(payload({ precisionsCholesky: [[1], [-1]] }), m), /diagonal/);
    const full = { covarianceType: 'full', weights: [1], means: [[0, 0]] };
    shapeError(() => DEFAULT_FACTORIES.gmm(payload({ ...full, precisionsCholesky: [[1, 0, 0.5, 1]] }), m), /upper triangular/);
    shapeError(() => DEFAULT_FACTORIES.gmm(payload({ ...full, precisionsCholesky: [[1, 0, 0]] }), m), /expected 4/);
    shapeError(() => DEFAULT_FACTORIES.gmm(payload({ scaler: { mean: [0], scale: [0] } }), m), /scale\[0\] is zero/);
  });
});

describe('kmeans', () => {
  const m = manifestFor('kmeans', 2, ['a', 'b']);
  it('hand-computed softmax over negative squared distances', () => {
    const ev = DEFAULT_FACTORIES.kmeans({ kind: 'kmeans', formatVersion: 1, centers: [[0, 0], [1, 1]], temperature: 2 }, m);
    // distances² from (1, 0): 1 and 1 → equal
    expectClose(run(ev, [1, 0]), [0.5, 0.5]);
    // from (0, 0): 0 and 2 → logits 0 and −1
    const p = 1 / (1 + Math.exp(-1));
    expectClose(run(ev, [0, 0]), [p, 1 - p]);
  });
  it('a small temperature approaches the hard nearest-centre label', () => {
    const ev = DEFAULT_FACTORIES.kmeans({ kind: 'kmeans', formatVersion: 1, centers: [[0, 0], [1, 1]], temperature: 1e-3 }, m);
    expectClose(run(ev, [0.4, 0.4]), [1, 0]);
  });
  it('rejects ragged centres', () => {
    shapeError(() => DEFAULT_FACTORIES.kmeans({ kind: 'kmeans', formatVersion: 1, centers: [[0, 0], [1]], temperature: 1 }, m), /expected 2/);
  });
});

describe('trees', () => {
  it('NaN takes the default branch at each split', () => {
    const ev = build('trees');
    // Tree 0 splits on f0 with defaultLeft = true → node 1, then f1 = 0 → leaf 3 (0.4).
    // Tree 1 splits on f2 with defaultLeft = false → right leaf (0.25). Tree 2 is a leaf (0.05).
    const margin = -0.2 + 0.4 + 0.25 + 0.05;
    expectClose(run(ev, [Number.NaN, 0, Number.NaN, 0]), [1 / (1 + Math.exp(-margin))]);
  });

  it('compares in float32 like XGBoost', () => {
    // Tree 1's threshold 0.100000002 rounds to float32(0.1), so x = 0.1 goes right (0.25), not left (−0.3).
    const ev = build('trees', { objective: 'identity' });
    const out = run(ev, [0.2, 0.3, 0.1, 0]);
    expectClose(out, [-0.2 - 0.1 + 0.25 + 0.05]);
  });

  const tree = (patch: Record<string, unknown>) => ({
    feature: [0, -1, -1],
    threshold: [0.5, 0, 0],
    left: [1, -1, -1],
    right: [2, -1, -1],
    defaultLeft: [false, false, false],
    value: [0, 1, 2],
    ...patch,
  });
  const payload = (t: Record<string, unknown>) => ({
    kind: 'trees',
    formatVersion: 1,
    nFeatures: 2,
    baseMargin: 0,
    objective: 'identity',
    trees: [t],
  });
  const m = manifestFor('trees', 2, ['y']);

  it('rejects malformed trees', () => {
    expect(run(DEFAULT_FACTORIES.trees(payload(tree({})), m), [0.7, 0])).toEqual([2]);
    shapeError(() => DEFAULT_FACTORIES.trees(payload(tree({ left: [0, -1, -1] })), m), /children must be after their parent/);
    shapeError(() => DEFAULT_FACTORIES.trees(payload(tree({ right: [3, -1, -1] })), m), /inside the tree/);
    shapeError(() => DEFAULT_FACTORIES.trees(payload(tree({ feature: [2, -1, -1] })), m), /outside 0\.\.1/);
    shapeError(() => DEFAULT_FACTORIES.trees(payload(tree({ left: [1, 2, -1] })), m), /leaf 1 has children/);
    shapeError(() => DEFAULT_FACTORIES.trees(payload(tree({ value: [0, 1] })), m), /tree 0 value has 2 values/);
  });
});

describe('calibration', () => {
  const m = manifestFor('calibration', 1, ['p']);
  it('passes NaN through and clamps outside the points', () => {
    const ev = build('calibration');
    expect(Number.isNaN(run(ev, [Number.NaN])[0])).toBe(true);
    expectClose(run(ev, [-1e9]), [0]);
    expectClose(run(ev, [1e9]), [0.95]);
  });
  it('rejects unsorted or mismatched points', () => {
    const p = (x: number[], y: number[]) => ({ kind: 'calibration', formatVersion: 1, x, y });
    shapeError(() => DEFAULT_FACTORIES.calibration(p([0, 1, 1], [0, 1, 1]), m), /strictly increasing/);
    shapeError(() => DEFAULT_FACTORIES.calibration(p([0, 2, 1], [0, 1, 1]), m), /strictly increasing/);
    shapeError(() => DEFAULT_FACTORIES.calibration(p([0, 1], [0, 1, 1]), m), /calibration y has 3 values/);
  });
});

describe('mlp', () => {
  const m = manifestFor('mlp', 2, ['a', 'b']);
  const layer = (inSize: number, outSize: number, weights: number[], bias: number[], activation: string) => ({
    inSize,
    outSize,
    weights,
    bias,
    activation,
  });
  it('hand-computed two-layer network (row-major weights)', () => {
    const ev = DEFAULT_FACTORIES.mlp(
      {
        kind: 'mlp',
        formatVersion: 1,
        layers: [layer(2, 2, [1, 2, -1, 1], [0, 0.5], 'relu'), layer(2, 2, [1, 0, 1, -1], [0, 0], 'tanh')],
      },
      m,
    );
    // x = (1, 1): h = relu(3, 0.5) = (3, 0.5); y = tanh(3, 2.5)
    expectClose(run(ev, [1, 1]), [Math.tanh(3), Math.tanh(2.5)]);
    // x = (−1, 0): h = relu(−1, 1.5) = (0, 1.5); y = tanh(0, −1.5)
    expectClose(run(ev, [-1, 0]), [0, Math.tanh(-1.5)]);
  });
  it('rejects layer size mismatches', () => {
    const p = (layers: unknown[]) => ({ kind: 'mlp', formatVersion: 1, layers });
    shapeError(() => DEFAULT_FACTORIES.mlp(p([layer(2, 2, [1, 2, 3], [0, 0], 'linear')]), m), /weights has 3 values, expected 4/);
    shapeError(() => DEFAULT_FACTORIES.mlp(p([layer(2, 2, [1, 2, 3, 4], [0], 'linear')]), m), /bias has 1 values/);
    shapeError(
      () => DEFAULT_FACTORIES.mlp(p([layer(2, 3, [1, 2, 3, 4, 5, 6], [0, 0, 0], 'linear'), layer(2, 2, [1, 2, 3, 4], [0, 0], 'linear')]), m),
      /takes 2 inputs but layer 0 gives 3/,
    );
  });

  it('maskedArgmax picks the best allowed action, lowest index on ties, −1 when all masked', () => {
    const v = Float32Array.from([0.1, 0.9, 0.9, 2]);
    expect(maskedArgmax(v, Uint8Array.from([1, 1, 1, 1]))).toBe(3);
    expect(maskedArgmax(v, Uint8Array.from([1, 1, 1, 0]))).toBe(1);
    expect(maskedArgmax(v, Uint8Array.from([1, 0, 0, 0]))).toBe(0);
    expect(maskedArgmax(v, Uint8Array.from([0, 0, 0, 0]))).toBe(-1);
    expect(maskedArgmax(Float32Array.from([-Infinity, -5]), Uint8Array.from([1, 0]))).toBe(0);
  });
});

describe('linear-ts', () => {
  const ref = EXPECTED.models['linear-ts'];
  const ev = build('linear-ts') as LinearTsEvaluator;

  it('online updates reach the numpy precision-form posterior', () => {
    const post = ev.createPosterior();
    for (const u of ref.updates!) post.update(u.arm, Float32Array.from(u.x), u.reward);
    expect(post.updates).toBe(ref.updates!.length);
    const mean = new Float64Array(ev.dim);
    const cov = new Float64Array(ev.dim * ev.dim);
    ref.posterior!.forEach((p, a) => {
      post.read(a, mean, cov);
      expectClose(Array.from(mean), p.mean, 1e-9);
      expectClose(Array.from(cov), p.cov, 1e-9);
    });
    // The prior (evaluate) is untouched, a second posterior starts fresh, and reset restores the prior.
    expectClose(run(ev, ref.cases[1].input), ref.cases[1].output);
    const fresh = ev.createPosterior();
    const a = new Float32Array(5);
    const b = new Float32Array(5);
    const x = Float32Array.from(ref.cases[1].input);
    fresh.meanScores(x, a);
    ev.evaluate(x, b);
    expect(Array.from(a)).toEqual(Array.from(b));
    post.reset();
    expect(post.updates).toBe(0);
    post.meanScores(x, a);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('sampleTheta draws from N(μ, Σ) (sample mean and covariance)', () => {
    const post = ev.createPosterior();
    const rng = new SeededRNG(7);
    const d = ev.dim;
    const n = 40_000;
    const theta = new Float32Array(d);
    const sum = new Float64Array(d);
    const sumSq = new Float64Array(d * d);
    for (let s = 0; s < n; s++) {
      post.sampleTheta(2, rng, theta);
      for (let i = 0; i < d; i++) {
        sum[i] += theta[i];
        for (let j = 0; j < d; j++) sumSq[i * d + j] += theta[i] * theta[j];
      }
    }
    const mu = new Float64Array(d);
    const cov = new Float64Array(d * d);
    post.read(2, mu, cov);
    for (let i = 0; i < d; i++) {
      const m = sum[i] / n;
      expect(Math.abs(m - mu[i])).toBeLessThan(4 * Math.sqrt(cov[i * d + i] / n));
      for (let j = 0; j < d; j++) {
        const c = sumSq[i * d + j] / n - (sum[i] / n) * (sum[j] / n);
        expect(Math.abs(c - cov[i * d + j])).toBeLessThan(0.03);
      }
    }
  });

  it('sampleScores matches N(μᵀx, xᵀΣx) per arm, also after updates', () => {
    const post = ev.createPosterior();
    for (const u of ref.updates!) post.update(u.arm, Float32Array.from(u.x), u.reward);
    const x = Float32Array.from([0.5, -0.25, 1, 0.75]);
    const rng = new SeededRNG(11);
    const A = ev.arms.length;
    const n = 40_000;
    const out = new Float32Array(A);
    const sum = new Float64Array(A);
    const sumSq = new Float64Array(A);
    for (let s = 0; s < n; s++) {
      post.sampleScores(x, rng, out);
      for (let a = 0; a < A; a++) {
        sum[a] += out[a];
        sumSq[a] += out[a] * out[a];
      }
    }
    const mean = new Float64Array(ev.dim);
    const cov = new Float64Array(ev.dim * ev.dim);
    for (let a = 0; a < A; a++) {
      post.read(a, mean, cov);
      let m = 0;
      let v = 0;
      for (let i = 0; i < ev.dim; i++) {
        m += mean[i] * x[i];
        for (let j = 0; j < ev.dim; j++) v += x[i] * cov[i * ev.dim + j] * x[j];
      }
      const sm = sum[a] / n;
      const sv = sumSq[a] / n - sm * sm;
      expect(Math.abs(sm - m)).toBeLessThan(4 * Math.sqrt(v / n));
      expect(Math.abs(sv / v - 1)).toBeLessThan(0.05);
    }
  });

  it('is deterministic for a seed and uses a fixed number of draws', () => {
    const count = (seed: number) => {
      let draws = 0;
      const base = new SeededRNG(seed);
      const rng = { next: () => (draws++, base.next()) };
      return { rng, draws: () => draws };
    };
    const x = Float32Array.from([1, 0, 0, 0]);
    const p1 = ev.createPosterior();
    const p2 = ev.createPosterior();
    const c1 = count(3);
    const c2 = count(3);
    const o1 = new Float32Array(5);
    const o2 = new Float32Array(5);
    p1.sampleScores(x, c1.rng, o1);
    p2.sampleScores(x, c2.rng, o2);
    expect(Array.from(o1)).toEqual(Array.from(o2));
    expect(c1.draws()).toBe(2 * 5);
    p1.sampleTheta(0, c1.rng, new Float32Array(4));
    expect(c1.draws()).toBe(2 * 5 + 2 * 4);
  });

  it('a long run of updates keeps the covariance symmetric and samplable', () => {
    const post = ev.createPosterior();
    const rng = new SeededRNG(5);
    const x = new Float32Array(ev.dim);
    for (let s = 0; s < 5000; s++) {
      for (let i = 0; i < ev.dim; i++) x[i] = rng.range(-1, 1);
      post.update(0, x, rng.range(-1, 1));
    }
    const mean = new Float64Array(ev.dim);
    const cov = new Float64Array(ev.dim * ev.dim);
    post.read(0, mean, cov);
    for (let i = 0; i < ev.dim; i++) for (let j = 0; j < ev.dim; j++) expect(cov[i * ev.dim + j]).toBe(cov[j * ev.dim + i]);
    const theta = new Float32Array(ev.dim);
    post.sampleTheta(0, rng, theta);
    expect(Array.from(theta).every(Number.isFinite)).toBe(true);
    // Non-finite rewards are ignored.
    post.update(0, x, Number.NaN);
    expect(post.updates).toBe(5000);
  });

  it('choleskyInto factors SPD matrices and rejects the rest', () => {
    const a = Float64Array.from([4, 2, 2, 3]);
    const l = new Float64Array(4);
    expect(choleskyInto(a, l, 2)).toBe(true);
    expectClose(Array.from(l), [2, 0, 1, Math.sqrt(2)], 1e-12);
    expect(choleskyInto(Float64Array.from([1, 2, 2, 1]), l, 2)).toBe(false);
  });

  it('rejects inconsistent payloads', () => {
    const f = fixture('linear-ts');
    const p = f.payload as { priors: { mean: number[]; cov: number[] }[]; arms: string[] };
    const withPrior = (prior: { mean: number[]; cov: number[] }) => ({ ...f.payload, priors: [prior, ...p.priors.slice(1)] });
    const make = (payload: unknown, manifest = f.manifest) => () => DEFAULT_FACTORIES['linear-ts'](payload, manifest);
    const eye = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    shapeError(make(withPrior({ mean: [0, 0, 0], cov: eye })), /mean has 3 values, expected 4/);
    shapeError(make(withPrior({ mean: [0, 0, 0, 0], cov: eye.slice(1) })), /cov has 15 values/);
    shapeError(make(withPrior({ mean: [0, 0, 0, 0], cov: [1, 0.5, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] })), /not symmetric/);
    shapeError(make(withPrior({ mean: [0, 0, 0, 0], cov: [1, 2, 0, 0, 2, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] })), /not positive definite/);
    shapeError(make({ ...f.payload, priors: p.priors.slice(1) }), /priors has 4 values, expected 5/);
    shapeError(make({ ...f.payload, arms: ['a', 'a', 'b', 'c', 'd'] }), /unique/);
    shapeError(make(f.payload, { ...f.manifest, outputs: ['a', 'b', 'c', 'd', 'e'] }), /differ from manifest outputs/);
    shapeError(make({ ...f.payload, noiseVar: 0 }), /noiseVar/);
  });
});

describe('evaluate allocates nothing and stays within budget', () => {
  // Allocation syntax that must not appear in per-call code (thrown RangeErrors on misuse are allowed).
  const ALLOCATING = /\bnew (?!RangeError)|\[\]|=>|\bfunction\b|\.(map|filter|slice|concat|reduce|forEach)\(|\.\.\./;
  /** Function body only (the `function name(...)` header is not per-call work). */
  const hot = (fn: unknown) => {
    const src = String(fn);
    return src.slice(src.indexOf('{') + 1);
  };

  it('evaluate bodies and the helpers they call contain no allocation', async () => {
    const common = await import('../../../src/ai/registry/evaluators/common');
    for (const helper of [common.applyScaler, common.softmaxInto]) expect(hot(helper)).not.toMatch(ALLOCATING);
    for (const kind of MODEL_KINDS) expect(hot(build(kind).evaluate), kind).not.toMatch(ALLOCATING);
    const post = (build('linear-ts') as LinearTsEvaluator).createPosterior();
    for (const m of ['meanScores', 'sampleScores', 'sampleTheta', 'update', 'read', 'reset'] as const) {
      expect(hot(post[m]), m).not.toMatch(ALLOCATING);
    }
  });

  it('evaluate writes into the caller buffer and returns nothing', () => {
    for (const kind of MODEL_KINDS) {
      const ev = build(kind);
      const out = new Float32Array(ev.outputSize).fill(-123);
      const input = Float32Array.from(EXPECTED.models[kind].cases[0].input);
      const before = Array.from(input);
      expect(ev.evaluate(input, out)).toBeUndefined();
      expect(Array.from(out).some((v) => v === -123)).toBe(false);
      expect(Array.from(input)).toEqual(before);
    }
  });

  it('costOps for realistic sizes fits the budgets in src/data/mlee.ts', () => {
    const range = (n: number, f: (i: number) => number = () => 0) => Array.from({ length: n }, (_, i) => f(i));
    const eye = (d: number) => range(d * d, (i) => (i % (d + 1) === 0 ? 1 : 0));
    const labels = (n: number) => range(n).map((_, i) => `o${i}`);
    // Profiler: 16 features, 6 full-covariance components.
    const gmm = DEFAULT_FACTORIES.gmm(
      { kind: 'gmm', formatVersion: 1, covarianceType: 'full', weights: range(6, () => 1 / 6), means: range(6).map(() => range(16)), precisionsCholesky: range(6).map(() => eye(16)), scaler: { mean: range(16), scale: range(16, () => 1) } },
      manifestFor('gmm', 16, labels(6)),
    );
    const kmeans = DEFAULT_FACTORIES.kmeans(
      { kind: 'kmeans', formatVersion: 1, centers: range(8).map(() => range(16)), temperature: 1, scaler: { mean: range(16), scale: range(16, () => 1) } },
      manifestFor('kmeans', 16, labels(8)),
    );
    // Threat: 200 trees of depth 6 (complete binary trees, 127 nodes).
    const deep = (depth: number) => {
      const n = 2 ** (depth + 1) - 1;
      const internal = 2 ** depth - 1;
      return {
        feature: range(n, (i) => (i < internal ? i % 20 : -1)),
        threshold: range(n, () => 0.5),
        left: range(n, (i) => (i < internal ? 2 * i + 1 : -1)),
        right: range(n, (i) => (i < internal ? 2 * i + 2 : -1)),
        defaultLeft: range(n).map(() => false),
        value: range(n, () => 0.01),
      };
    };
    const trees = DEFAULT_FACTORIES.trees(
      { kind: 'trees', formatVersion: 1, nFeatures: 20, baseMargin: 0, objective: 'logistic', trees: range(200).map(() => deep(6)) },
      manifestFor('trees', 20, ['p']),
    );
    const calibration = DEFAULT_FACTORIES.calibration(
      { kind: 'calibration', formatVersion: 1, x: range(64, (i) => i), y: range(64, (i) => i / 63) },
      manifestFor('calibration', 1, ['p']),
    );
    // Elite policy: 24 → 64 → 64 → 8.
    const dense = (i: number, o: number, activation: string) => ({ inSize: i, outSize: o, weights: range(i * o, () => 0.01), bias: range(o), activation });
    const mlp = DEFAULT_FACTORIES.mlp(
      { kind: 'mlp', formatVersion: 1, layers: [dense(24, 64, 'tanh'), dense(64, 64, 'tanh'), dense(64, 8, 'linear')], scaler: { mean: range(24), scale: range(24, () => 1) } },
      manifestFor('mlp', 24, labels(8)),
    );
    // Director: 8-dimensional context, 8 intents.
    const linearTs = DEFAULT_FACTORIES['linear-ts'](
      { kind: 'linear-ts', formatVersion: 1, dim: 8, arms: labels(8), priors: range(8).map(() => ({ mean: range(8), cov: eye(8) })), noiseVar: 1 },
      manifestFor('linear-ts', 8, labels(8)),
    );
    for (const ev of [gmm, kmeans, trees, calibration, mlp, linearTs]) {
      expect(ev.costOps, ev.kind).toBeLessThanOrEqual(MLEE.budgets[ev.kind].costOps);
    }
    expect(trees.costOps).toBe(2 + 200 * 7);
  });
});
