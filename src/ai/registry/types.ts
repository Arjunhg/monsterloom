/**
 * Model registry types (living-ecosystem-engine task 2.2, Req 2).
 */
import type { ArtifactManifest, ModelKind } from '../contracts';

/**
 * A loaded model, ready to run inside a Sim step: synchronous, no allocation
 * per call, no async (Req 2.4). Evaluators for each kind come in task 2.3.
 */
export interface Evaluator {
  readonly kind: ModelKind;
  /** Input vector length; must equal the manifest's feature field count. */
  readonly inputSize: number;
  /** Output vector length; must equal the manifest's output count. */
  readonly outputSize: number;
  /** Cost re-estimated from the payload (not trusted from the manifest). */
  readonly costOps: number;
  /** Reads `input`, writes `outputSize` values into `out`. */
  evaluate(input: Float32Array, out: Float32Array): void;
}

/**
 * Builds an evaluator from a schema-valid payload. Throws when the payload's
 * shape is inconsistent in ways JSON Schema can't express (array lengths,
 * unsorted calibration points, non-positive scales, …).
 */
export type EvaluatorFactory = (payload: unknown, manifest: ArtifactManifest) => Evaluator;

/**
 * Reads artifact files relative to the models root. The browser version
 * fetches `models/` next to the game build; the Node version reads a folder.
 * Rejects when a file is missing or unreadable.
 */
export interface ArtifactSource {
  readText(path: string): Promise<string>;
}

/** Why a model isn't available. Each feature falls back to its rule-based version. */
export type ModelProblem =
  | 'not-in-set'
  | 'duplicate'
  | 'unreadable'
  | 'too-large'
  | 'bad-json'
  | 'bad-manifest'
  | 'id-mismatch'
  | 'game-version'
  | 'feature-schema'
  | 'checksum'
  | 'cost'
  | 'bad-payload'
  | 'kind-mismatch'
  | 'no-evaluator'
  | 'evaluator-error'
  | 'shape'
  | 'slow';

export interface ModelReportEntry {
  readonly modelId: string;
  readonly status: 'ok' | ModelProblem;
  /** One-line reason, also written to the log. Empty when ok. */
  readonly detail: string;
  /** Artifact version when the manifest was readable. */
  readonly version?: string;
}

export interface LoadReport {
  /** Model set requested, or null when no set was loaded. */
  readonly modelSet: string | null;
  /** Set-level problem (index missing, invalid, or set not listed). */
  readonly setProblem: string | null;
  readonly entries: readonly ModelReportEntry[];
}

export const EMPTY_REPORT: LoadReport = Object.freeze({ modelSet: null, setProblem: null, entries: [] });
