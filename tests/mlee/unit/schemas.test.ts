// Feature: living-ecosystem-engine, task 2.1: schema descriptors and generated JSON Schemas (Req 2.2, 4.5)
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MODEL_KINDS, type ArtifactManifest } from '../../../src/ai/contracts';
import { ARTIFACT_SCHEMA } from '../../../src/ai/registry/artifactSchema';
import { checkBundleRefs, renderSchemaFile, s, toJsonSchema, validate, type SchemaBundle } from '../../../src/ai/schemaGen';
import { SCHEMA_BUNDLES, SCHEMA_DIR } from '../../../src/ai/schemas';

const HASH = 'a'.repeat(64);

const manifest: ArtifactManifest = {
  modelId: 'threat',
  version: '1.0.0',
  kind: 'trees',
  featureSchema: { name: 'threat', version: 1, fields: ['hp_ratio', 'density_r200'] },
  outputs: ['p_critical'],
  minGameVersion: '1.0.0',
  sha256: HASH,
  costOps: 1200,
  trainedOn: { dataset: 'ds-0007', commit: 'abc1234' },
  metrics: { pr_auc: 0.71, brier: 0.08 },
};

const scaler = { mean: [0, 1], scale: [1, 2] };
const payloads: Record<string, Record<string, unknown>> = {
  gmm: {
    kind: 'gmm',
    formatVersion: 1,
    covarianceType: 'diag',
    weights: [0.4, 0.6],
    means: [[0, 0], [1, 1]],
    precisionsCholesky: [[1, 1], [2, 2]],
    scaler,
  },
  kmeans: { kind: 'kmeans', formatVersion: 1, centers: [[0, 0], [1, 1]], temperature: 1 },
  trees: {
    kind: 'trees',
    formatVersion: 1,
    nFeatures: 2,
    baseMargin: -1.2,
    objective: 'logistic',
    trees: [
      {
        feature: [0, -1, -1],
        threshold: [0.5, 0, 0],
        left: [1, -1, -1],
        right: [2, -1, -1],
        defaultLeft: [true, false, false],
        value: [0, -0.3, 0.4],
      },
    ],
  },
  calibration: { kind: 'calibration', formatVersion: 1, x: [0, 0.5, 1], y: [0, 0.4, 1] },
  mlp: {
    kind: 'mlp',
    formatVersion: 1,
    layers: [{ inSize: 2, outSize: 1, weights: [0.5, -0.5], bias: [0], activation: 'tanh' }],
  },
  'linear-ts': {
    kind: 'linear-ts',
    formatVersion: 1,
    dim: 2,
    arms: ['steady', 'breather'],
    priors: [
      { mean: [0, 0], cov: [1, 0, 0, 1] },
      { mean: [0, 0], cov: [1, 0, 0, 1] },
    ],
    noiseVar: 0.25,
  },
};

describe('generated schema files', () => {
  for (const bundle of SCHEMA_BUNDLES) {
    it(`schemas/${bundle.file} is up to date (run "npm run schema:gen" after changing a descriptor)`, () => {
      const file = join(SCHEMA_DIR, bundle.file);
      expect(existsSync(file), `${file} is missing; run npm run schema:gen`).toBe(true);
      const committed = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
      expect(committed).toBe(renderSchemaFile(bundle));
    });

    it(`${bundle.file} has no dangling refs and is valid JSON with $defs`, () => {
      expect(checkBundleRefs(bundle)).toEqual([]);
      const doc = JSON.parse(renderSchemaFile(bundle));
      expect(doc.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
      expect(doc.$id).toBe(bundle.file);
      expect(Object.keys(doc.$defs)).toEqual(Object.keys(bundle.defs));
    });
  }

  it('file names are unique and versioned', () => {
    const names = SCHEMA_BUNDLES.map((b) => b.file);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^[a-z]+\.v[0-9]+\.json$/);
  });
});

describe('artifact schema', () => {
  it('has one payload format for every model kind, all in the payload union', () => {
    const union = ARTIFACT_SCHEMA.defs.payload;
    expect(union.type).toBe('anyOf');
    const refs = union.type === 'anyOf' ? union.options.map((o) => (o.type === 'ref' ? o.name : '?')) : [];
    expect([...refs].sort()).toEqual([...MODEL_KINDS].sort());
    for (const kind of MODEL_KINDS) {
      const def = ARTIFACT_SCHEMA.defs[kind];
      expect(def?.type).toBe('object');
      if (def?.type === 'object') expect(def.properties.kind).toEqual({ type: 'const', value: kind, description: undefined });
    }
  });

  it('manifest properties are exactly the ArtifactManifest contract fields', () => {
    const def = ARTIFACT_SCHEMA.defs.manifest;
    expect(def.type === 'object' ? Object.keys(def.properties).sort() : []).toEqual(Object.keys(manifest).sort());
  });

  it('accepts a valid manifest and a valid payload of every kind', () => {
    expect(validate(ARTIFACT_SCHEMA, 'manifest', manifest)).toEqual([]);
    for (const kind of MODEL_KINDS) {
      expect(validate(ARTIFACT_SCHEMA, 'payload', payloads[kind]), kind).toEqual([]);
      expect(validate(ARTIFACT_SCHEMA, kind, payloads[kind]), kind).toEqual([]);
    }
  });

  it('rejects broken manifests with a path to the problem', () => {
    const bad = (patch: Record<string, unknown>) => validate(ARTIFACT_SCHEMA, 'manifest', { ...manifest, ...patch });
    expect(bad({ sha256: 'XYZ' })).toEqual([`$.sha256: 'XYZ' does not match ^[0-9a-f]{64}$`]);
    expect(bad({ version: '1.0' })[0]).toContain('$.version');
    expect(bad({ kind: 'onnx' })[0]).toContain('$.kind');
    expect(bad({ costOps: 1.5 })).toEqual(['$.costOps: expected integer, got 1.5']);
    expect(bad({ costOps: -1 })[0]).toContain('minimum');
    expect(bad({ featureSchema: { name: 'threat', version: 1, fields: [] } })[0]).toContain('$.featureSchema.fields');
    expect(bad({ metrics: { auc: 'high' } })).toEqual(['$.metrics.auc: expected finite number, got string']);
    expect(bad({ extra: 1 })).toEqual(["$: unexpected 'extra'"]);
    const { outputs: _drop, ...missing } = manifest;
    expect(validate(ARTIFACT_SCHEMA, 'manifest', missing)).toEqual(["$: missing 'outputs'"]);
  });

  it('rejects broken payloads and reports the closest kind', () => {
    const trees = payloads.trees as { trees: Array<Record<string, unknown>> } & Record<string, unknown>;
    expect(validate(ARTIFACT_SCHEMA, 'payload', { ...trees, objective: 'softmax' })[0]).toContain('$.objective');
    expect(validate(ARTIFACT_SCHEMA, 'payload', { ...trees, formatVersion: 2 })).toEqual(['$.formatVersion: expected 1, got 2']);
    expect(validate(ARTIFACT_SCHEMA, 'payload', { ...payloads.mlp, layers: [] })).toEqual(['$.layers: fewer than 1 items']);
    expect(validate(ARTIFACT_SCHEMA, 'payload', { kind: 'unknown', formatVersion: 1 }).length).toBeGreaterThan(0);
    expect(validate(ARTIFACT_SCHEMA, 'payload', null).length).toBeGreaterThan(0);
  });

  it('never accepts non-finite numbers (they are not valid JSON)', () => {
    expect(validate(ARTIFACT_SCHEMA, 'calibration', { ...(payloads.calibration as object), y: [0, NaN, 1] })).toEqual([
      '$.y[1]: expected finite number, got number',
    ]);
  });
});

describe('schema descriptors', () => {
  const bundle: SchemaBundle = {
    file: 'probe.v1.json',
    title: 'probe',
    description: 'probe',
    defs: {
      point: s.object({ x: s.number(), y: s.number(), label: s.string() }, { optional: ['label'] }),
      shape: s.object({ points: s.array(s.ref('point'), { minItems: 1 }), tags: s.record(s.boolean(), { keyPattern: '^[a-z]+$' }), note: s.nullable(s.string()) }),
    },
  };

  it('emits required (non-optional) properties and closes objects', () => {
    const doc = toJsonSchema(bundle) as { $defs: Record<string, Record<string, unknown>> };
    expect(doc.$defs.point).toMatchObject({ type: 'object', required: ['x', 'y'], additionalProperties: false });
    expect(doc.$defs.shape.properties).toMatchObject({
      points: { type: 'array', items: { $ref: '#/$defs/point' }, minItems: 1 },
      tags: { type: 'object', additionalProperties: { type: 'boolean' }, propertyNames: { pattern: '^[a-z]+$' } },
      note: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    });
  });

  it('validates the same rules it emits', () => {
    expect(validate(bundle, 'shape', { points: [{ x: 1, y: 2 }], tags: { a: true }, note: null })).toEqual([]);
    expect(validate(bundle, 'shape', { points: [{ x: 1 }], tags: { A: true }, note: 3 })).toEqual([
      "$.points[0]: missing 'y'",
      "$.tags: key 'A' does not match ^[a-z]+$",
      '$.note: expected string, got number',
    ]);
    expect(validate(bundle, 'nope', {})).toEqual(["unknown definition 'nope' in probe.v1.json"]);
  });

  it('catches dangling refs and bad optional names', () => {
    expect(checkBundleRefs({ ...bundle, defs: { a: s.array(s.ref('missing')) } })).toEqual(["a[]: unknown ref 'missing'"]);
    expect(() => s.object({ a: s.number() }, { optional: ['b'] })).toThrow("optional 'b' is not a property");
  });
});
