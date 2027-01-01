/**
 * Model artifact formats (living-ecosystem-engine task 2.1, Req 2.2, 8.7).
 *
 * An artifact is two files exported by the Python lab:
 * - `<model>.manifest.json` (`manifest`): what the model is, its exact input
 *   order, the SHA-256 of the payload file and its cost estimate;
 * - `<model>.json` (`payload`): the numbers, in one of the per-kind formats
 *   below. The evaluators (task 2.3) read these formats.
 *
 * `public/models/index.json` (`index`) lists which manifests and payloads
 * make up each model set.
 *
 * Generated to `schemas/artifact.v1.json`. Python validates against
 * `#/$defs/manifest`, `#/$defs/payload` and `#/$defs/index`. Shape rules JSON Schema can't
 * express (matching array lengths, sorted calibration points) are checked when
 * an evaluator is built from the payload.
 */
import { MODEL_API_VERSION, MODEL_KINDS } from '../contracts';
import { s, type SchemaBundle } from '../schemaGen';

/** Payload format version, bumped only for incompatible payload changes. */
export const PAYLOAD_FORMAT_VERSION = 1;

/** Model-set index format version (`public/models/index.json`). */
export const INDEX_FORMAT_VERSION = 1;

/** True for a path an ArtifactSource may read: `index.json` or a safe relative `*.json` path. */
export function isSafeArtifactPath(path: string): boolean {
  return path === 'index.json' || new RegExp(ARTIFACT_PATH_PATTERN, 'u').test(path);
}

const SEMVER = '^[0-9]+\\.[0-9]+\\.[0-9]+$';
const IDENT = '^[a-z][a-z0-9_-]*$';
/**
 * Relative path to a JSON file inside the models root: lowercase segments, no
 * leading slash, no backslash, no "..", no scheme. Sources only read inside the root.
 */
const ARTIFACT_PATH = '^(?!.*\\.\\.)[a-z0-9][a-z0-9._-]*(/[a-z0-9][a-z0-9._-]*)*\\.json$';
export const ARTIFACT_PATH_PATTERN = ARTIFACT_PATH;

const vec = (description?: string) => s.array(s.number(), { description });
const nonEmptyVec = (description?: string) => s.array(s.number(), { minItems: 1, description });
const header = (kind: string) => ({
  kind: s.literal(kind),
  formatVersion: s.literal(PAYLOAD_FORMAT_VERSION, 'Payload format version'),
});

export const ARTIFACT_SCHEMA: SchemaBundle = {
  file: 'artifact.v1.json',
  title: 'MLEE model artifact',
  description:
    'Manifest and payload formats for models exported by the ML lab and evaluated by the game. Validate manifests against #/$defs/manifest and payloads against #/$defs/payload.',
  defs: {
    featureSchemaRef: s.object(
      {
        name: s.string({ pattern: IDENT, description: 'Feature descriptor name, e.g. "threat"' }),
        version: s.int({ minimum: 1 }),
        fields: s.array(s.string({ minLength: 1 }), {
          minItems: 1,
          description: 'Input field names in the exact order the model expects',
        }),
      },
      { description: 'Names and order of the model inputs; must equal the game feature descriptor' },
    ),

    manifest: s.object(
      {
        modelId: s.string({ pattern: IDENT, description: 'e.g. "profiler", "threat", "director", "elite-policy"' }),
        version: s.string({ pattern: SEMVER, description: 'Artifact version (semver)' }),
        kind: s.enum(MODEL_KINDS),
        featureSchema: s.ref('featureSchemaRef'),
        outputs: s.array(s.string({ minLength: 1 }), { minItems: 1, description: 'Output names in order' }),
        modelApi: s.string({
          pattern: SEMVER,
          default: MODEL_API_VERSION,
          description:
            'Model API version (semver) the artifact was exported for. The game loads it when the major version equals its MODEL_API_VERSION and it is not newer. The default is the current game value, which exporters should write.',
        }),
        sha256: s.string({ pattern: '^[0-9a-f]{64}$', description: 'SHA-256 (lowercase hex) of the payload file bytes' }),
        costOps: s.int({ minimum: 0, description: 'Static evaluation cost estimate, checked against the budget for this kind' }),
        trainedOn: s.object({
          dataset: s.string({ minLength: 1, description: 'Dataset id from its manifest' }),
          commit: s.string({ minLength: 1, description: 'Git commit of the training code' }),
        }),
        metrics: s.record(s.number(), { description: 'Evaluation metrics, e.g. {"pr_auc": 0.71}' }),
      },
      { description: 'Describes one exported model and points at its payload by hash' },
    ),

    scaler: s.object(
      {
        mean: nonEmptyVec('Per-feature mean subtracted first'),
        scale: nonEmptyVec('Per-feature divisor applied after the mean (non-zero)'),
      },
      { description: 'Standardisation applied to inputs before the model: (x - mean) / scale' },
    ),

    gmm: s.object(
      {
        ...header('gmm'),
        covarianceType: s.enum(['diag', 'full']),
        weights: nonEmptyVec('Mixture weights, one per component'),
        means: s.array(nonEmptyVec(), { minItems: 1, description: 'Component means, n_components × n_features' }),
        precisionsCholesky: s.array(nonEmptyVec(), {
          minItems: 1,
          description:
            'Per component: diag → n_features values; full → n_features² values, row-major (scikit-learn precisions_cholesky_)',
        }),
        scaler: s.ref('scaler'),
      },
      { optional: ['scaler'], description: 'Gaussian mixture; outputs soft membership per component' },
    ),

    kmeans: s.object(
      {
        ...header('kmeans'),
        centers: s.array(nonEmptyVec(), { minItems: 1, description: 'Cluster centres, n_clusters × n_features' }),
        temperature: s.number({ exclusiveMinimum: 0, description: 'Softmax temperature over negative squared distances' }),
        scaler: s.ref('scaler'),
      },
      { optional: ['scaler'], description: 'K-Means centres; outputs softmax membership' },
    ),

    tree: s.object(
      {
        feature: s.array(s.int({ minimum: -1 }), { minItems: 1, description: 'Split feature per node, -1 for a leaf' }),
        threshold: vec('Go left when x < threshold'),
        left: s.array(s.int({ minimum: -1 }), { description: 'Left child node index, -1 for a leaf' }),
        right: s.array(s.int({ minimum: -1 }), { description: 'Right child node index, -1 for a leaf' }),
        defaultLeft: s.array(s.boolean(), { description: 'Branch taken when the feature is missing (NaN)' }),
        value: vec('Leaf value (ignored for split nodes)'),
      },
      { description: 'One regression tree in flat arrays; node 0 is the root' },
    ),

    trees: s.object(
      {
        ...header('trees'),
        nFeatures: s.int({ minimum: 1 }),
        baseMargin: s.number({ description: 'Added to the sum of leaf values' }),
        objective: s.enum(['logistic', 'identity'], 'Link applied to the margin: logistic → probability'),
        trees: s.array(s.ref('tree'), { minItems: 1 }),
      },
      { description: 'Gradient-boosted trees (from XGBoost); output = objective(baseMargin + sum of leaves)' },
    ),

    calibration: s.object(
      {
        ...header('calibration'),
        x: s.array(s.number(), { minItems: 2, description: 'Strictly increasing input points' }),
        y: s.array(s.number(), { minItems: 2, description: 'Output at each point; linear between, clamped outside' }),
      },
      { description: 'Piecewise-linear calibration (e.g. fitted from isotonic regression)' },
    ),

    layer: s.object(
      {
        inSize: s.int({ minimum: 1 }),
        outSize: s.int({ minimum: 1 }),
        weights: nonEmptyVec('outSize × inSize values, row-major'),
        bias: nonEmptyVec('outSize values'),
        activation: s.enum(['linear', 'tanh', 'relu']),
      },
      { description: 'Dense layer: y = activation(W x + b)' },
    ),

    mlp: s.object(
      {
        ...header('mlp'),
        layers: s.array(s.ref('layer'), { minItems: 1 }),
        scaler: s.ref('scaler'),
      },
      { optional: ['scaler'], description: 'Small multilayer perceptron (policy networks); outputs the last layer' },
    ),

    linearTsArm: s.object({
      mean: nonEmptyVec('Posterior mean, dim values'),
      cov: nonEmptyVec('Posterior covariance, dim × dim values, row-major, symmetric positive definite'),
    }),

    'linear-ts': s.object(
      {
        ...header('linear-ts'),
        dim: s.int({ minimum: 1, description: 'Context vector length' }),
        arms: s.array(s.string({ minLength: 1 }), { minItems: 1, description: 'Arm (intent) ids in order' }),
        priors: s.array(s.ref('linearTsArm'), { minItems: 1, description: 'One prior per arm' }),
        noiseVar: s.number({ exclusiveMinimum: 0, description: 'Observation noise variance for online updates' }),
      },
      { description: 'Bayesian linear regression per arm, for contextual Thompson Sampling' },
    ),

    payload: s.anyOf(s.ref('gmm'), s.ref('kmeans'), s.ref('trees'), s.ref('calibration'), s.ref('mlp'), s.ref('linear-ts')),

    indexEntry: s.object(
      {
        modelId: s.string({ pattern: IDENT, description: 'Must equal the manifest modelId' }),
        manifest: s.string({ pattern: ARTIFACT_PATH, description: 'Manifest path, relative to the models root' }),
        payload: s.string({ pattern: ARTIFACT_PATH, description: 'Payload path, relative to the models root' }),
      },
      { description: 'One model in a set' },
    ),

    index: s.object(
      {
        formatVersion: s.literal(INDEX_FORMAT_VERSION, 'Index format version'),
        sets: s.record(
          s.object({ models: s.array(s.ref('indexEntry')) }),
          { keyPattern: IDENT, description: 'Model sets by id; a RunConfig names one set' },
        ),
      },
      { description: 'public/models/index.json: which artifacts make up each model set' },
    ),
  },
};
