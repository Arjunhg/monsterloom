/**
 * Gaussian mixture evaluator (living-ecosystem-engine task 2.3; profiler, Req 9).
 *
 * Output k = posterior membership of component k, the same quantity as
 * scikit-learn's `GaussianMixture.predict_proba`. Uses scikit-learn's
 * parametrisation: `precisions_cholesky_` P_k with precision = P_k P_kᵀ, so
 *   log N(x | k) = −½·(d·log 2π + ‖yₖ‖²) + Σ_j log P_k[j,j],  y_k[j] = Σ_i (x_i − μ_k,i)·P_k[i,j]
 * For 'diag', P_k is a vector of 1/σ. For 'full', it is d×d row-major and
 * upper triangular (as scikit-learn produces).
 */
import type { Evaluator, EvaluatorFactory } from '../types';
import {
  applyScaler,
  buildScaler,
  expectLength,
  fail,
  flattenRows,
  softmaxInto,
  toF64,
} from './common';

interface GmmPayload {
  kind: 'gmm';
  covarianceType: 'diag' | 'full';
  weights: number[];
  means: number[][];
  precisionsCholesky: number[][];
  scaler?: { mean: number[]; scale: number[] };
}

const LOG_2PI = Math.log(2 * Math.PI);

export const gmmFactory: EvaluatorFactory = (raw) => {
  const p = raw as GmmPayload;
  const K = p.weights.length;
  const d = p.means[0]?.length ?? 0;
  if (d < 1) fail('gmm means are empty');
  expectLength('gmm means', p.means, K);
  expectLength('gmm precisionsCholesky', p.precisionsCholesky, K);
  const full = p.covarianceType === 'full';
  const means = flattenRows('gmm means', p.means, d);
  const prec = flattenRows('gmm precisionsCholesky', p.precisionsCholesky, full ? d * d : d);

  const weights = toF64('gmm weights', p.weights);
  let wSum = 0;
  for (let k = 0; k < K; k++) {
    if (!(weights[k] > 0)) fail(`gmm weights[${k}] must be > 0`);
    wSum += weights[k];
  }
  if (Math.abs(wSum - 1) > 1e-6) fail(`gmm weights sum to ${wSum}, expected 1`);

  // Per component constant: log w_k − ½·d·log 2π + log det P_k.
  const constant = new Float64Array(K);
  for (let k = 0; k < K; k++) {
    let logDet = 0;
    for (let j = 0; j < d; j++) {
      const diag = full ? prec[k * d * d + j * d + j] : prec[k * d + j];
      if (!(diag > 0)) fail(`gmm precision Cholesky diagonal [${k}][${j}] must be > 0`);
      logDet += Math.log(diag);
      if (full) {
        for (let i = j + 1; i < d; i++) {
          if (Math.abs(prec[k * d * d + i * d + j]) > 1e-12) fail(`gmm precision Cholesky [${k}] is not upper triangular`);
        }
      }
    }
    constant[k] = Math.log(weights[k]) - 0.5 * d * LOG_2PI + logDet;
  }

  const scaler = buildScaler(p.scaler, d);
  const x = new Float64Array(d);
  const logits = new Float64Array(K);
  const costOps = K * (full ? d * d + 2 * d : 3 * d) + 3 * K + (scaler ? 2 * d : 0);

  const ev: Evaluator = {
    kind: 'gmm',
    inputSize: d,
    outputSize: K,
    costOps,
    evaluate(input, out) {
      applyScaler(scaler, input, x, d);
      for (let k = 0; k < K; k++) {
        const mo = k * d;
        let sq = 0;
        if (full) {
          const po = k * d * d;
          // y_j = Σ_{i≤j} (x_i − μ_i)·P[i,j]  (P upper triangular)
          for (let j = 0; j < d; j++) {
            let y = 0;
            for (let i = 0; i <= j; i++) y += (x[i] - means[mo + i]) * prec[po + i * d + j];
            sq += y * y;
          }
        } else {
          const po = k * d;
          for (let j = 0; j < d; j++) {
            const y = (x[j] - means[mo + j]) * prec[po + j];
            sq += y * y;
          }
        }
        logits[k] = constant[k] - 0.5 * sq;
      }
      softmaxInto(logits, K, out);
    },
  };
  return ev;
};
