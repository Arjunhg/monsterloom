/**
 * Test artifacts for the model registry (living-ecosystem-engine task 2.2).
 * Builds a manifest + payload pair with a correct SHA-256 and a fake evaluator
 * factory, so registry tests don't depend on the real evaluators (task 2.3).
 */
import type { ArtifactManifest, FeatureSchemaRef, ModelKind } from '../../../src/ai/contracts';
import { sha256Hex } from '../../../src/ai/registry/sha256';
import type { Evaluator, EvaluatorFactory } from '../../../src/ai/registry/types';

export const FEATURES: FeatureSchemaRef = { name: 'probe', version: 2, fields: ['hp_ratio', 'density', 'speed'] };

/** A calibration payload: valid for the schema and cheap to read. */
export function calibrationPayload(): Record<string, unknown> {
  return { kind: 'calibration', formatVersion: 1, x: [0, 0.5, 1], y: [0, 0.3, 1] };
}

export interface BuiltArtifact {
  manifest: ArtifactManifest;
  manifestText: string;
  payloadText: string;
}

export function buildArtifact(
  modelId: string,
  patch: Partial<ArtifactManifest> = {},
  payload: Record<string, unknown> = calibrationPayload(),
): BuiltArtifact {
  const payloadText = JSON.stringify(payload, null, 1) + '\n';
  const manifest: ArtifactManifest = {
    modelId,
    version: '1.2.3',
    kind: 'calibration',
    featureSchema: FEATURES,
    outputs: ['p'],
    minGameVersion: '1.0.0',
    sha256: sha256Hex(payloadText),
    costOps: 10,
    trainedOn: { dataset: 'ds-test', commit: 'abc1234' },
    metrics: { brier: 0.1 },
    ...patch,
  };
  return { manifest, manifestText: JSON.stringify(manifest, null, 2), payloadText };
}

/** Files for a set of artifacts under `<id>/manifest.json` and `<id>/payload.json`, plus index.json. */
export function setFiles(setId: string, artifacts: BuiltArtifact[]): Record<string, string> {
  const files: Record<string, string> = {};
  const models = artifacts.map((a) => {
    const id = a.manifest.modelId;
    files[`${id}/manifest.json`] = a.manifestText;
    files[`${id}/payload.json`] = a.payloadText;
    return { modelId: id, manifest: `${id}/manifest.json`, payload: `${id}/payload.json` };
  });
  files['index.json'] = JSON.stringify({ formatVersion: 1, sets: { [setId]: { models } } });
  return files;
}

export interface FakeOptions {
  inputSize?: number;
  outputSize?: number;
  costOps?: number;
  throws?: string;
  /** Called on every evaluate (lets a test advance a fake clock). */
  onEvaluate?: () => void;
}

/** Fake evaluator factory: output[0] = sum of inputs. */
export function fakeFactory(o: FakeOptions = {}): EvaluatorFactory {
  return (_payload, manifest) => {
    if (o.throws) throw new Error(o.throws);
    const ev: Evaluator = {
      kind: manifest.kind,
      inputSize: o.inputSize ?? manifest.featureSchema.fields.length,
      outputSize: o.outputSize ?? manifest.outputs.length,
      costOps: o.costOps ?? 8,
      evaluate(input, out) {
        o.onEvaluate?.();
        let sum = 0;
        for (let i = 0; i < input.length; i++) sum += input[i];
        out[0] = sum;
      },
    };
    return ev;
  };
}

export function factories(o: FakeOptions = {}): Partial<Record<ModelKind, EvaluatorFactory>> {
  return { calibration: fakeFactory(o) };
}
