/**
 * K-Means evaluator (living-ecosystem-engine task 2.3; profiler alternative, Req 9.2).
 *
 * Output k = softmax(−‖x − c_k‖² / temperature): a soft assignment to the
 * cluster centres. With a small temperature it approaches the hard nearest-centre label.
 */
import type { Evaluator, EvaluatorFactory } from '../types';
import { applyScaler, buildScaler, fail, flattenRows, softmaxInto } from './common';

interface KmeansPayload {
  kind: 'kmeans';
  centers: number[][];
  temperature: number;
  scaler?: { mean: number[]; scale: number[] };
}

export const kmeansFactory: EvaluatorFactory = (raw) => {
  const p = raw as KmeansPayload;
  const K = p.centers.length;
  const d = p.centers[0]?.length ?? 0;
  if (d < 1) fail('kmeans centers are empty');
  if (!(p.temperature > 0) || !Number.isFinite(p.temperature)) fail('kmeans temperature must be > 0');
  const centers = flattenRows('kmeans centers', p.centers, d);
  const invT = 1 / p.temperature;
  const scaler = buildScaler(p.scaler, d);
  const x = new Float64Array(d);
  const logits = new Float64Array(K);

  const ev: Evaluator = {
    kind: 'kmeans',
    inputSize: d,
    outputSize: K,
    costOps: K * (2 * d + 3) + (scaler ? 2 * d : 0),
    evaluate(input, out) {
      applyScaler(scaler, input, x, d);
      for (let k = 0; k < K; k++) {
        let sq = 0;
        for (let j = 0; j < d; j++) {
          const v = x[j] - centers[k * d + j];
          sq += v * v;
        }
        logits[k] = -sq * invT;
      }
      softmaxInto(logits, K, out);
    },
  };
  return ev;
};
