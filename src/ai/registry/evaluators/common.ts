/**
 * Shared pieces for the model evaluators (living-ecosystem-engine task 2.3).
 *
 * Factories run once at load and may allocate. `evaluate` runs inside Sim
 * steps: it uses only buffers allocated by the factory, never awaits and never
 * creates arrays, objects or closures (Req 2.4). Maths is done in float64 and
 * the result written to the caller's Float32Array.
 */

/** Thrown by a factory when a schema-valid payload is still inconsistent (registry reports 'evaluator-error'). */
export class PayloadShapeError extends Error {}

export function fail(message: string): never {
  throw new PayloadShapeError(message);
}

export function expectLength(what: string, values: readonly unknown[], n: number): void {
  if (values.length !== n) fail(`${what} has ${values.length} values, expected ${n}`);
}

/** Copies a number array into a Float64Array, rejecting non-finite values. */
export function toF64(what: string, values: readonly number[]): Float64Array {
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${what}[${i}] is not a finite number`);
    out[i] = v;
  }
  return out;
}

/** Input standardisation `(x - mean) / scale`, stored as mean and 1/scale. */
export interface Scaler {
  readonly mean: Float64Array;
  readonly invScale: Float64Array;
}

/** Builds the optional scaler for `d` inputs. Scales must be finite and non-zero. */
export function buildScaler(raw: { mean: number[]; scale: number[] } | undefined, d: number): Scaler | null {
  if (!raw) return null;
  expectLength('scaler.mean', raw.mean, d);
  expectLength('scaler.scale', raw.scale, d);
  const mean = toF64('scaler.mean', raw.mean);
  const scale = toF64('scaler.scale', raw.scale);
  const invScale = new Float64Array(d);
  for (let i = 0; i < d; i++) {
    if (scale[i] === 0) fail(`scaler.scale[${i}] is zero`);
    invScale[i] = 1 / scale[i];
  }
  return { mean, invScale };
}

/** Writes the scaled input into `dst` (or copies it when there is no scaler). */
export function applyScaler(scaler: Scaler | null, input: Float32Array, dst: Float64Array, d: number): void {
  if (scaler) for (let i = 0; i < d; i++) dst[i] = (input[i] - scaler.mean[i]) * scaler.invScale[i];
  else for (let i = 0; i < d; i++) dst[i] = input[i];
}

/** Numerically stable softmax of `logits[0..n)` written to `out`. */
export function softmaxInto(logits: Float64Array, n: number, out: Float32Array): void {
  let max = -Infinity;
  for (let k = 0; k < n; k++) if (logits[k] > max) max = logits[k];
  let sum = 0;
  for (let k = 0; k < n; k++) {
    const e = Math.exp(logits[k] - max);
    logits[k] = e;
    sum += e;
  }
  for (let k = 0; k < n; k++) out[k] = logits[k] / sum;
}

/** Rows of a matrix must all have length `d`; returns them flattened row-major. */
export function flattenRows(what: string, rows: readonly (readonly number[])[], d: number): Float64Array {
  const out = new Float64Array(rows.length * d);
  for (let r = 0; r < rows.length; r++) {
    expectLength(`${what}[${r}]`, rows[r], d);
    out.set(toF64(`${what}[${r}]`, rows[r] as number[]), r * d);
  }
  return out;
}
