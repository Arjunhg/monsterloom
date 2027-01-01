// Feature: living-ecosystem-engine, task 2.2: model registry and safe fallback (Req 2.1–2.5)
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MODEL_API_VERSION } from '../../../src/ai/contracts';
import { MemoryArtifactSource } from '../../../src/ai/registry/MemoryArtifactSource';
import { ModelRegistry, compareVersions, isModelApiCompatible, MAX_ARTIFACT_BYTES } from '../../../src/ai/registry/ModelRegistry';
import { sha256Hex } from '../../../src/ai/registry/sha256';
import { buildArtifact, calibrationPayload, factories, FEATURES, setFiles, type FakeOptions } from '../helpers/artifacts';

function registry(files: Record<string, string>, fake: FakeOptions = {}, modelApi?: string) {
  const source = new MemoryArtifactSource(files);
  const logs: string[] = [];
  const reg = new ModelRegistry({
    source,
    modelApi,
    features: [FEATURES],
    factories: factories(fake),
    log: (l) => logs.push(l),
  });
  return { reg, source, logs };
}

describe('ModelRegistry: loading', () => {
  it('loads a valid set and serves its evaluator', async () => {
    const { reg, logs } = registry(setFiles('s1', [buildArtifact('threat'), buildArtifact('profiler')]));
    const report = await reg.load('s1');
    expect(report.setProblem).toBeNull();
    expect(report.entries.map((e) => [e.modelId, e.status, e.version])).toEqual([
      ['threat', 'ok', '1.2.3'],
      ['profiler', 'ok', '1.2.3'],
    ]);
    const ev = reg.get('threat');
    expect(ev).not.toBeNull();
    const out = new Float32Array(1);
    ev!.evaluate(new Float32Array([1, 2, 3]), out);
    expect(out[0]).toBe(6);
    expect(reg.manifest('threat')?.modelId).toBe('threat');
    expect(reg.summary()).toBe('s1: 2/2 ok');
    expect(logs).toEqual([]);
  });

  it('returns null for a model that was never listed', async () => {
    const { reg } = registry(setFiles('s1', [buildArtifact('threat')]));
    await reg.load('s1');
    expect(reg.get('director')).toBeNull();
  });

  it('null unloads everything', async () => {
    const { reg } = registry(setFiles('s1', [buildArtifact('threat')]));
    await reg.load('s1');
    const report = await reg.load(null);
    expect(report).toEqual({ modelSet: null, setProblem: null, entries: [] });
    expect(reg.get('threat')).toBeNull();
    expect(reg.summary()).toBe('none loaded (rule fallbacks)');
  });

  it('reports a missing, broken or incomplete index as a set problem and never rejects', async () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{}, "index 'index.json' could not be read"],
      [{ 'index.json': '{oops' }, 'index is not valid JSON'],
      [{ 'index.json': JSON.stringify({ formatVersion: 2, sets: {} }) }, 'index.json is invalid'],
      [{ 'index.json': JSON.stringify({ formatVersion: 1, sets: {} }) }, "set 's1' is not in index.json"],
      [
        { 'index.json': JSON.stringify({ formatVersion: 1, sets: { s1: { models: [{ modelId: 'x', manifest: '../secret.json', payload: 'x/p.json' }] } } }) },
        'index.json is invalid',
      ],
    ];
    for (const [files, expected] of cases) {
      const { reg, logs } = registry(files);
      const report = await reg.load('s1');
      expect(report.setProblem).toContain(expected);
      expect(report.entries).toEqual([]);
      expect(logs).toHaveLength(1);
      expect(reg.summary()).toBe('s1: unavailable (rule fallbacks)');
    }
  });

  it('ships an empty, valid public/models/index.json', async () => {
    const { readFileSync } = await import('node:fs');
    const { validate } = await import('../../../src/ai/schemaGen');
    const { ARTIFACT_SCHEMA } = await import('../../../src/ai/registry/artifactSchema');
    const index = JSON.parse(readFileSync('public/models/index.json', 'utf8'));
    expect(validate(ARTIFACT_SCHEMA, 'index', index)).toEqual([]);
    expect(index.sets).toEqual({});
  });
});

describe('ModelRegistry: rejections (each model falls back on its own)', () => {
  /** Loads `bad` next to a good model and returns bad's report entry. */
  async function rejectWith(
    bad: { manifestText: string; payloadText: string; manifest: { modelId: string } },
    opts: { fake?: FakeOptions; modelApi?: string; edit?: (files: Record<string, string>) => void } = {},
  ) {
    const files = setFiles('s1', [buildArtifact('good'), bad as never]);
    opts.edit?.(files);
    const { reg, logs, source } = registry(files, opts.fake, opts.modelApi);
    const report = await reg.load('s1');
    const entry = report.entries.find((e) => e.modelId === bad.manifest.modelId)!;
    // Wherever the bad model fails, the good one in the same set still loads.
    expect(report.entries.find((e) => e.modelId === 'good')?.status).toBe('ok');
    expect(reg.get('good')).not.toBeNull();
    expect(reg.get(bad.manifest.modelId)).toBeNull();
    expect(logs.filter((l) => l.includes(`'${bad.manifest.modelId}'`))).toHaveLength(1);
    return { entry, logs, source };
  }

  it('unreadable or missing files', async () => {
    const { entry } = await rejectWith(buildArtifact('m'), { edit: (f) => delete f['m/manifest.json'] });
    expect(entry.status).toBe('unreadable');
    const second = await rejectWith(buildArtifact('m'), { edit: (f) => delete f['m/payload.json'] });
    expect(second.entry.status).toBe('unreadable');
  });

  it('manifest that is not JSON, or not a manifest', async () => {
    const a = buildArtifact('m');
    expect((await rejectWith({ ...a, manifestText: '{' })).entry.status).toBe('bad-json');
    const noOutputs = { ...a.manifest } as Record<string, unknown>;
    delete noOutputs.outputs;
    const r = await rejectWith({ ...a, manifestText: JSON.stringify(noOutputs) });
    expect(r.entry.status).toBe('bad-manifest');
    expect(r.entry.detail).toContain("missing 'outputs'");
  });

  it('index id that differs from the manifest id', async () => {
    const a = buildArtifact('m', { modelId: 'other' });
    const entry = (await rejectWith({ ...a, manifest: { modelId: 'm' } })).entry;
    expect(entry.status).toBe('id-mismatch');
  });

  it('model exported for an incompatible model API', async () => {
    const newer = await rejectWith(buildArtifact('m', { modelApi: '1.3.0' }), { modelApi: '1.2.0' });
    expect(newer.entry.status).toBe('model-api');
    expect(newer.entry.detail).toBe('exported for model API 1.3.0, the game implements 1.2.0');
    const otherMajor = await rejectWith(buildArtifact('m', { modelApi: '2.0.0' }), { modelApi: '1.2.0' });
    expect(otherMajor.entry.status).toBe('model-api');
  });

  it('a major bump on the game side retires every older model', async () => {
    const { reg } = registry(setFiles('s1', [buildArtifact('a', { modelApi: '1.9.0' }), buildArtifact('b', { modelApi: '1.0.0' })]), {}, '2.0.0');
    expect((await reg.load('s1')).entries.map((e) => e.status)).toEqual(['model-api', 'model-api']);
  });

  it('models exported for an older minor or patch of the same major still load', async () => {
    for (const modelApi of ['1.0.0', '1.1.0', '1.2.0']) {
      const { reg } = registry(setFiles('s1', [buildArtifact('m', { modelApi })]), {}, '1.2.0');
      expect((await reg.load('s1')).entries[0].status, modelApi).toBe('ok');
    }
  });

  it('defaults to the MODEL_API_VERSION in contracts.ts', async () => {
    const { reg } = registry(setFiles('s1', [buildArtifact('m', { modelApi: MODEL_API_VERSION })]));
    expect((await reg.load('s1')).entries[0].status).toBe('ok');
  });

  it('feature schema with an unknown name, another version or another field order', async () => {
    const swapped = { ...FEATURES, fields: ['density', 'hp_ratio', 'speed'] };
    for (const featureSchema of [{ ...FEATURES, name: 'nope' }, { ...FEATURES, version: 3 }, swapped, { ...FEATURES, fields: FEATURES.fields.slice(0, 2) }]) {
      expect((await rejectWith(buildArtifact('m', { featureSchema }))).entry.status).toBe('feature-schema');
    }
  });

  it('payload whose bytes differ from the manifest hash', async () => {
    const a = buildArtifact('m');
    const r = await rejectWith({ ...a, payloadText: a.payloadText.replace('0.3', '0.4') });
    expect(r.entry.status).toBe('checksum');
  });

  it('declared cost over the budget for its kind', async () => {
    expect((await rejectWith(buildArtifact('m', { costOps: 257 }))).entry.status).toBe('cost');
  });

  it('payload that fails the schema, or whose kind differs from the manifest', async () => {
    const bad = { ...calibrationPayload(), x: [0] };
    expect((await rejectWith(buildArtifact('m', {}, bad))).entry.status).toBe('bad-payload');
    const kmeans = { kind: 'kmeans', formatVersion: 1, centers: [[0, 0, 0]], temperature: 1 };
    expect((await rejectWith(buildArtifact('m', {}, kmeans))).entry.status).toBe('kind-mismatch');
  });

  it('kind without an evaluator, evaluator that throws, wrong sizes or real cost over budget', async () => {
    const gmmPayload = { kind: 'gmm', formatVersion: 1, covarianceType: 'diag', weights: [1], means: [[0, 0, 0]], precisionsCholesky: [[1, 1, 1]] };
    expect((await rejectWith(buildArtifact('m', { kind: 'gmm' }, gmmPayload))).entry.status).toBe('no-evaluator');

    const thrower = registry(setFiles('s1', [buildArtifact('m')]), { throws: 'x and y differ in length' });
    expect((await thrower.reg.load('s1')).entries[0]).toMatchObject({ status: 'evaluator-error', detail: 'x and y differ in length' });

    for (const fake of [{ inputSize: 2 }, { outputSize: 2 }]) {
      const r = registry(setFiles('s1', [buildArtifact('m')]), fake);
      expect((await r.reg.load('s1')).entries[0].status).toBe('shape');
    }
    const costly = registry(setFiles('s1', [buildArtifact('m')]), { costOps: 10_000 });
    expect((await costly.reg.load('s1')).entries[0]).toMatchObject({ status: 'cost' });
  });

  it('files over the size limit', async () => {
    const a = buildArtifact('m');
    const huge = JSON.stringify({ ...a.manifest, pad: 'x'.repeat(MAX_ARTIFACT_BYTES) });
    expect((await rejectWith({ ...a, manifestText: huge })).entry.status).toBe('too-large');
  });

  it('a model listed twice keeps only the first', async () => {
    const files = setFiles('s1', [buildArtifact('m')]);
    const index = JSON.parse(files['index.json']);
    index.sets.s1.models.push(index.sets.s1.models[0]);
    files['index.json'] = JSON.stringify(index);
    const { reg } = registry(files);
    const report = await reg.load('s1');
    expect(report.entries.map((e) => e.status)).toEqual(['ok', 'duplicate']);
    expect(reg.get('m')).not.toBeNull();
  });

  it('checks in the documented order and stops reading at the first failure', async () => {
    // Another model API and a wrong hash: the model API check wins, the payload is never read.
    const a = buildArtifact('m', { modelApi: '9.0.0', sha256: 'f'.repeat(64) });
    const { entry, source } = await rejectWith(a);
    expect(entry.status).toBe('model-api');
    expect(source.reads).not.toContain('m/payload.json');
    // Feature mismatch is also found before the payload is read.
    const b = await rejectWith(buildArtifact('m', { featureSchema: { ...FEATURES, version: 9 } }));
    expect(b.source.reads).not.toContain('m/payload.json');
  });

  // Feature: living-ecosystem-engine, Property 5: Invalid artifacts never load
  it('any single-character change to a payload is caught by the checksum', async () => {
    const a = buildArtifact('m');
    await fc.assert(
      fc.asyncProperty(fc.nat({ max: a.payloadText.length - 1 }), fc.string({ minLength: 1, maxLength: 1 }), async (i, ch) => {
        fc.pre(a.payloadText[i] !== ch);
        const payloadText = a.payloadText.slice(0, i) + ch + a.payloadText.slice(i + 1);
        const { reg } = registry(setFiles('s1', [{ ...a, payloadText }]));
        const report = await reg.load('s1');
        expect(report.entries[0].status).toBe('checksum');
        expect(reg.get('m')).toBeNull();
      }),
      { numRuns: 150 },
    );
  });

  it('never loads a manifest with one field changed to an invalid value', async () => {
    const a = buildArtifact('m');
    const mutations: Array<[string, unknown]> = [
      ['sha256', 'A'.repeat(64)],
      ['version', '1.2'],
      ['kind', 'onnx'],
      ['costOps', -1],
      ['costOps', 1.5],
      ['modelApi', 'latest'],
      ['modelApi', '1.0'],
      ['outputs', []],
      ['featureSchema', { ...FEATURES, fields: [] }],
      ['metrics', { auc: 'good' }],
    ];
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...mutations), async ([key, value]) => {
        const manifestText = JSON.stringify({ ...a.manifest, [key]: value });
        const { reg } = registry(setFiles('s1', [{ ...a, manifestText }]));
        const report = await reg.load('s1');
        expect(report.entries[0].status).not.toBe('ok');
        expect(reg.get('m')).toBeNull();
      }),
      { numRuns: 100 },
    );
  });
});

describe('ModelRegistry: concurrency', () => {
  it('a newer load wins even if an older one finishes later', async () => {
    const files = { ...setFiles('slow', [buildArtifact('a')]), ...setFiles('fast', [buildArtifact('b')]) };
    files['index.json'] = JSON.stringify({
      formatVersion: 1,
      sets: {
        slow: JSON.parse(setFiles('slow', [buildArtifact('a')])['index.json']).sets.slow,
        fast: JSON.parse(setFiles('fast', [buildArtifact('b')])['index.json']).sets.fast,
      },
    });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const mem = new MemoryArtifactSource(files);
    const source = {
      async readText(path: string) {
        if (path === 'a/payload.json') await gate;
        return mem.readText(path);
      },
    };
    const reg = new ModelRegistry({ source, features: [FEATURES], factories: factories() });
    const slow = reg.load('slow');
    await reg.load('fast');
    release();
    await slow;
    expect(reg.report.modelSet).toBe('fast');
    expect(reg.get('b')).not.toBeNull();
    expect(reg.get('a')).toBeNull();
  });
});

describe('compareVersions', () => {
  it('orders dotted numeric versions', () => {
    expect(compareVersions('1.0.19', '1.0.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.9.9', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('2.0.0', '10.0.0')).toBeLessThan(0);
  });
});

describe('isModelApiCompatible', () => {
  it('needs the same major and an artifact that is not newer', () => {
    expect(isModelApiCompatible('1.0.0', '1.0.0')).toBe(true);
    expect(isModelApiCompatible('1.4.2', '1.0.0')).toBe(true);
    expect(isModelApiCompatible('1.4.2', '1.4.3')).toBe(false);
    expect(isModelApiCompatible('1.4.2', '1.5.0')).toBe(false);
    expect(isModelApiCompatible('2.0.0', '1.9.9')).toBe(false);
    expect(isModelApiCompatible('1.9.9', '2.0.0')).toBe(false);
    expect(isModelApiCompatible('10.0.0', '9.0.0')).toBe(false);
  });

  it('MODEL_API_VERSION is semver', () => {
    expect(MODEL_API_VERSION).toMatch(/^[0-9]+\.[0-9]+\.[0-9]+$/);
  });
});

describe('sha256 in fixtures', () => {
  it('buildArtifact stores the hash of the exact payload text', () => {
    const a = buildArtifact('m');
    expect(a.manifest.sha256).toBe(sha256Hex(a.payloadText));
  });
});
