// Feature: living-ecosystem-engine, task 4.3: models exported by the Python lab load and match (Req 2.2, 8.7)
/**
 * End to end: tests/fixtures/mlee/exported/ holds models trained in Python
 * (scikit-learn, XGBoost, PyTorch, linear-ts priors) and promoted with the
 * lab's exporter, the same way `mlee promote` writes public/models/. The game's
 * registry must load every one of them and reproduce the outputs Python
 * recorded in golden.json. Regenerate with make_exported.py in that folder.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ArtifactManifest, FeatureSchemaRef } from '../../../src/ai/contracts';
import { DEFAULT_FACTORIES } from '../../../src/ai/registry/evaluators';
import { ModelRegistry } from '../../../src/ai/registry/ModelRegistry';
import { FsArtifactSource } from '../../../headless/FsArtifactSource';

const ROOT = 'tests/fixtures/mlee/exported';
const SET = 'examples';

interface Golden {
  modelId: string;
  version: string;
  payloadSha256: string;
  tolerance: number;
  inputs: (number | null)[][];
  outputs: (number | null)[][];
}

interface Entry {
  modelId: string;
  manifest: string;
  payload: string;
}

const index = JSON.parse(readFileSync(join(ROOT, 'index.json'), 'utf8')) as { sets: Record<string, { models: Entry[] }> };
const entries = index.sets[SET].models;
const read = <T>(path: string): T => JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as T;
const manifests = new Map(entries.map((e) => [e.modelId, read<ArtifactManifest>(e.manifest)]));
const goldens = new Map(entries.map((e) => [e.modelId, read<Golden>(e.manifest.replace('manifest.json', 'golden.json'))]));
const features: FeatureSchemaRef[] = [...manifests.values()].map((m) => m.featureSchema);
const nan = (v: number | null) => (v === null ? Number.NaN : v);

describe('models exported by the Python lab', () => {
  it('cover every model kind', () => {
    const kinds = new Set([...manifests.values()].map((m) => m.kind));
    expect([...kinds].sort()).toEqual(Object.keys(DEFAULT_FACTORIES).sort());
  });

  it('all load through the registry and reproduce Python’s golden outputs', async () => {
    const reg = new ModelRegistry({ source: new FsArtifactSource(ROOT), gameVersion: '1.0.0', features, factories: DEFAULT_FACTORIES });
    const report = await reg.load(SET);
    expect(report.setProblem).toBeNull();
    expect(report.entries.filter((e) => e.status !== 'ok')).toEqual([]);
    expect(report.entries).toHaveLength(entries.length);

    for (const e of entries) {
      const manifest = manifests.get(e.modelId)!;
      const golden = goldens.get(e.modelId)!;
      expect(golden.payloadSha256, e.modelId).toBe(manifest.sha256);
      const ev = reg.get(e.modelId)!;
      // The cost the game computes from the payload equals what the exporter wrote.
      expect(ev.costOps, e.modelId).toBe(manifest.costOps);
      const out = new Float32Array(ev.outputSize);
      let worst = 0;
      golden.inputs.forEach((row, r) => {
        const input = Float32Array.from(row.map(nan));
        // Golden inputs are float32 values already, so the game sees exactly what Python evaluated.
        input.forEach((v, i) => expect(Object.is(v, nan(row[i])) || v === nan(row[i]), `${e.modelId} input ${r}`).toBe(true));
        ev.evaluate(input, out);
        golden.outputs[r].forEach((want, i) => {
          const got = out[i];
          if (want === null) expect(Number.isNaN(got), `${e.modelId} row ${r} output ${i}`).toBe(true);
          else worst = Math.max(worst, Math.abs(got - want) / Math.max(1, Math.abs(want)));
        });
      });
      expect(worst, `${e.modelId} worst error`).toBeLessThanOrEqual(golden.tolerance);
    }
  });
});
