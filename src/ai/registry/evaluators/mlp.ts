/**
 * Multilayer perceptron evaluator (living-ecosystem-engine task 2.3; learned policies, Req 19.5).
 *
 * Dense layers y = activation(W·x + b), W row-major outSize × inSize, as in a
 * PyTorch `nn.Linear` weight. Outputs the last layer (logits for a policy).
 * `maskedArgmax` picks the best allowed action (Req 19.6).
 */
import type { Evaluator, EvaluatorFactory } from '../types';
import { applyScaler, buildScaler, expectLength, fail, toF64 } from './common';

type Activation = 'linear' | 'tanh' | 'relu';

interface LayerPayload {
  inSize: number;
  outSize: number;
  weights: number[];
  bias: number[];
  activation: Activation;
}

interface MlpPayload {
  kind: 'mlp';
  layers: LayerPayload[];
  scaler?: { mean: number[]; scale: number[] };
}

const ACT: Record<Activation, number> = { linear: 0, tanh: 1, relu: 2 };

export const mlpFactory: EvaluatorFactory = (raw) => {
  const p = raw as MlpPayload;
  const L = p.layers.length;
  if (L < 1) fail('mlp has no layers');
  let width = 0;
  let costOps = 0;
  const weights: Float64Array[] = [];
  const biases: Float64Array[] = [];
  const ins = new Int32Array(L);
  const outs = new Int32Array(L);
  const acts = new Uint8Array(L);
  p.layers.forEach((layer, i) => {
    if (i > 0 && layer.inSize !== p.layers[i - 1].outSize) {
      fail(`mlp layer ${i} takes ${layer.inSize} inputs but layer ${i - 1} gives ${p.layers[i - 1].outSize}`);
    }
    expectLength(`mlp layer ${i} weights`, layer.weights, layer.inSize * layer.outSize);
    expectLength(`mlp layer ${i} bias`, layer.bias, layer.outSize);
    weights.push(toF64(`mlp layer ${i} weights`, layer.weights));
    biases.push(toF64(`mlp layer ${i} bias`, layer.bias));
    ins[i] = layer.inSize;
    outs[i] = layer.outSize;
    acts[i] = ACT[layer.activation];
    width = Math.max(width, layer.inSize, layer.outSize);
    costOps += layer.inSize * layer.outSize + 2 * layer.outSize;
  });
  const d = ins[0];
  const outSize = outs[L - 1];
  const scaler = buildScaler(p.scaler, d);
  if (scaler) costOps += 2 * d;
  // Two ping-pong buffers wide enough for every layer.
  const bufA = new Float64Array(width);
  const bufB = new Float64Array(width);

  const ev: Evaluator = {
    kind: 'mlp',
    inputSize: d,
    outputSize: outSize,
    costOps,
    evaluate(input, out) {
      applyScaler(scaler, input, bufA, d);
      let src = bufA;
      let dst = bufB;
      for (let l = 0; l < L; l++) {
        const w = weights[l];
        const b = biases[l];
        const nIn = ins[l];
        const nOut = outs[l];
        const act = acts[l];
        for (let o = 0; o < nOut; o++) {
          let s = b[o];
          const row = o * nIn;
          for (let i = 0; i < nIn; i++) s += w[row + i] * src[i];
          dst[o] = act === 1 ? Math.tanh(s) : act === 2 ? (s > 0 ? s : 0) : s;
        }
        const t = src;
        src = dst;
        dst = t;
      }
      for (let o = 0; o < outSize; o++) out[o] = src[o];
    },
  };
  return ev;
};

/**
 * Index of the largest value whose mask entry is non-zero, or −1 when every
 * action is masked. Ties go to the lowest index, so the choice is deterministic.
 */
export function maskedArgmax(values: Float32Array, mask: Uint8Array): number {
  let best = -1;
  let bestV = -Infinity;
  const n = Math.min(values.length, mask.length);
  for (let i = 0; i < n; i++) {
    if (mask[i] !== 0 && (best < 0 || values[i] > bestV)) {
      best = i;
      bestV = values[i];
    }
  }
  return best;
}
