/**
 * Gradient-boosted trees evaluator (living-ecosystem-engine task 2.3; threat model, Req 10).
 *
 * Output = objective(baseMargin + Σ leaf values), with 'logistic' → sigmoid
 * (probability) and 'identity' → the raw margin.
 *
 * Follows XGBoost's split rule: go left when x < threshold, take the node's
 * default branch when x is missing (NaN). XGBoost compares in float32, so
 * thresholds are rounded to float32 and inputs are Float32Array already.
 *
 * Each tree is flat arrays with node 0 as the root. Children must have a
 * larger index than their parent (XGBoost's breadth-first numbering), which
 * also guarantees evaluation terminates.
 */
import type { Evaluator, EvaluatorFactory } from '../types';
import { expectLength, fail, toF64 } from './common';

interface TreePayload {
  feature: number[];
  threshold: number[];
  left: number[];
  right: number[];
  defaultLeft: boolean[];
  value: number[];
}

interface TreesPayload {
  kind: 'trees';
  nFeatures: number;
  baseMargin: number;
  objective: 'logistic' | 'identity';
  trees: TreePayload[];
}

export const treesFactory: EvaluatorFactory = (raw) => {
  const p = raw as TreesPayload;
  const nFeatures = p.nFeatures;
  if (!Number.isInteger(nFeatures) || nFeatures < 1) fail('trees nFeatures must be a positive integer');
  if (!Number.isFinite(p.baseMargin)) fail('trees baseMargin is not finite');

  // All trees packed end to end; node indices are offset into the packed arrays.
  const total = p.trees.reduce((n, t) => n + t.feature.length, 0);
  const feature = new Int32Array(total);
  const threshold = new Float32Array(total);
  const left = new Int32Array(total);
  const right = new Int32Array(total);
  const defaultLeft = new Uint8Array(total);
  const value = new Float64Array(total);
  const roots = new Int32Array(p.trees.length);
  let costOps = 2;

  let offset = 0;
  p.trees.forEach((t, ti) => {
    const n = t.feature.length;
    const where = `tree ${ti}`;
    for (const [name, arr] of [
      ['threshold', t.threshold],
      ['left', t.left],
      ['right', t.right],
      ['defaultLeft', t.defaultLeft],
      ['value', t.value],
    ] as const) {
      expectLength(`${where} ${name}`, arr, n);
    }
    const thr = toF64(`${where} threshold`, t.threshold);
    const val = toF64(`${where} value`, t.value);
    const depth = new Int32Array(n);
    let maxDepth = 0;
    for (let i = 0; i < n; i++) {
      const f = t.feature[i];
      const l = t.left[i];
      const r = t.right[i];
      if (f === -1) {
        if (l !== -1 || r !== -1) fail(`${where} leaf ${i} has children`);
      } else {
        if (!Number.isInteger(f) || f < 0 || f >= nFeatures) fail(`${where} node ${i} splits on feature ${f}, outside 0..${nFeatures - 1}`);
        for (const c of [l, r]) {
          if (!Number.isInteger(c) || c <= i || c >= n) fail(`${where} node ${i} has child ${c}; children must be after their parent and inside the tree`);
          depth[c] = Math.max(depth[c], depth[i] + 1);
        }
      }
      if (depth[i] > maxDepth) maxDepth = depth[i];
      const g = offset + i;
      feature[g] = f;
      threshold[g] = thr[i]; // rounded to float32 like XGBoost
      left[g] = l === -1 ? -1 : offset + l;
      right[g] = r === -1 ? -1 : offset + r;
      defaultLeft[g] = t.defaultLeft[i] ? 1 : 0;
      value[g] = val[i];
    }
    roots[ti] = offset;
    costOps += maxDepth + 1;
    offset += n;
  });

  const logistic = p.objective === 'logistic';
  const base = p.baseMargin;
  const nTrees = roots.length;

  const ev: Evaluator = {
    kind: 'trees',
    inputSize: nFeatures,
    outputSize: 1,
    costOps,
    evaluate(input, out) {
      let margin = base;
      for (let t = 0; t < nTrees; t++) {
        let node = roots[t];
        while (feature[node] !== -1) {
          const v = input[feature[node]];
          node = v !== v ? (defaultLeft[node] ? left[node] : right[node]) : v < threshold[node] ? left[node] : right[node];
        }
        margin += value[node];
      }
      out[0] = logistic ? 1 / (1 + Math.exp(-margin)) : margin;
    },
  };
  return ev;
};
