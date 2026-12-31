/**
 * Piecewise-linear calibration (living-ecosystem-engine task 2.3; threat calibration, Req 10.2).
 *
 * One input, one output: linear interpolation between the points (x_i, y_i),
 * clamped to y_0 below x_0 and to y_last above x_last. Points come from the
 * Python lab (for example the steps of an isotonic regression).
 */
import type { Evaluator, EvaluatorFactory } from '../types';
import { expectLength, fail, toF64 } from './common';

interface CalibrationPayload {
  kind: 'calibration';
  x: number[];
  y: number[];
}

export const calibrationFactory: EvaluatorFactory = (raw) => {
  const p = raw as CalibrationPayload;
  const n = p.x.length;
  if (n < 2) fail('calibration needs at least 2 points');
  expectLength('calibration y', p.y, n);
  const xs = toF64('calibration x', p.x);
  const ys = toF64('calibration y', p.y);
  for (let i = 1; i < n; i++) {
    if (!(xs[i] > xs[i - 1])) fail(`calibration x must be strictly increasing (x[${i}] = ${xs[i]} ≤ x[${i - 1}] = ${xs[i - 1]})`);
  }

  const ev: Evaluator = {
    kind: 'calibration',
    inputSize: 1,
    outputSize: 1,
    costOps: Math.ceil(Math.log2(n)) + 4,
    evaluate(input, out) {
      const v = input[0];
      if (!(v > xs[0])) {
        out[0] = v !== v ? Number.NaN : ys[0];
        return;
      }
      if (v >= xs[n - 1]) {
        out[0] = ys[n - 1];
        return;
      }
      // Binary search for the segment with xs[lo] ≤ v < xs[lo + 1].
      let lo = 0;
      let hi = n - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (xs[mid] <= v) lo = mid;
        else hi = mid;
      }
      const t = (v - xs[lo]) / (xs[hi] - xs[lo]);
      out[0] = ys[lo] + t * (ys[hi] - ys[lo]);
    },
  };
  return ev;
};
