/**
 * Model registry (living-ecosystem-engine task 2.2, Req 2.1–2.5).
 *
 * Loads a model set listed in `index.json`, checks every artifact and keeps
 * only the ones that pass. Anything missing, broken, incompatible or too
 * costly is logged once and left out, so its feature uses the rule-based
 * fallback. Loading is async and happens between runs; `get()` is sync.
 *
 * Checks per model, in order (Req 2.2):
 *   1. manifest is JSON and matches `artifact.v1.json#/$defs/manifest`
 *   2. manifest modelApi is compatible with the game's MODEL_API_VERSION
 *   3. feature schema (name, version, exact field order) equals the game's
 *   4. payload SHA-256 equals the manifest
 *   5. manifest costOps ≤ budget for its kind
 *   6. payload matches `#/$defs/payload` and its kind equals the manifest kind
 *   7. an evaluator builds without throwing, its sizes match the manifest and
 *      its own cost estimate is within budget
 *
 * The registry has no clock of its own (engine boundary, task 1.4). When the
 * host passes `clock`, `get()` returns timed evaluators and `endRun()` disables
 * any model whose average evaluation time exceeded its budget, from the next
 * run on. A run never loses a model part-way through, so runs stay
 * deterministic. The headless runner passes no clock, so it never disables models.
 */
import { MLEE, type MleeTuning } from '../../data/mlee';
import { MODEL_API_VERSION, type ArtifactManifest, type FeatureSchemaRef, type ModelKind } from '../contracts';
import { validate } from '../schemaGen';
import { ARTIFACT_SCHEMA } from './artifactSchema';
import { sha256Bytes, utf8Bytes } from './sha256';
import {
  EMPTY_REPORT,
  type ArtifactSource,
  type Evaluator,
  type EvaluatorFactory,
  type LoadReport,
  type ModelProblem,
  type ModelReportEntry,
} from './types';

export const INDEX_PATH = 'index.json';
/** Largest artifact file read (bytes). The whole shipped model folder is budgeted at 300 KB. */
export const MAX_ARTIFACT_BYTES = 512 * 1024;
/** Minimum timed calls in a run before the watchdog judges a model. */
export const WATCHDOG_MIN_CALLS = 20;

export interface ModelRegistryOptions {
  source: ArtifactSource;
  /** Model API the game implements. Default MODEL_API_VERSION; tests override it. */
  modelApi?: string;
  /** Feature descriptors the game computes. A model must use one of them exactly. */
  features?: readonly FeatureSchemaRef[];
  /** Evaluator factory per model kind (task 2.3). A kind without one can't load. */
  factories?: Partial<Record<ModelKind, EvaluatorFactory>>;
  budgets?: MleeTuning['budgets'];
  /** One-line log sink (PlatformService.log in the game). */
  log?: (line: string) => void;
  /** Milliseconds clock for the browser watchdog. Omit for deterministic hosts. */
  clock?: () => number;
}

/** Compares dotted numeric versions ("1.0.19"). Returns <0, 0 or >0. Non-numeric parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * True when an artifact exported for model API `artifact` runs on a game
 * implementing `game`: same major version, and the artifact's is not newer.
 */
export function isModelApiCompatible(game: string, artifact: string): boolean {
  const major = (v: string) => Number.parseInt(v.split('.')[0], 10) || 0;
  return major(game) === major(artifact) && compareVersions(game, artifact) >= 0;
}

class Rejected extends Error {
  constructor(
    readonly problem: ModelProblem,
    detail: string,
  ) {
    super(detail);
  }
}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Rejected('bad-json', `${what} is not valid JSON (${(e as Error).message})`);
  }
}

function sameFields(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((f, i) => f === b[i]);
}

interface Timing {
  calls: number;
  totalMs: number;
}

interface Loaded {
  manifest: ArtifactManifest;
  evaluator: Evaluator;
  /** Same evaluator wrapped with timing, when a clock is present. */
  timed: Evaluator;
  timing: Timing;
}

export class ModelRegistry {
  private readonly opts: Required<Omit<ModelRegistryOptions, 'clock' | 'log'>> &
    Pick<ModelRegistryOptions, 'clock'> & { log: (line: string) => void };
  private models = new Map<string, Loaded>();
  private slow = new Set<string>();
  private current: LoadReport = EMPTY_REPORT;
  private generation = 0;

  constructor(options: ModelRegistryOptions) {
    this.opts = {
      source: options.source,
      modelApi: options.modelApi ?? MODEL_API_VERSION,
      features: options.features ?? [],
      factories: options.factories ?? {},
      budgets: options.budgets ?? MLEE.budgets,
      log: options.log ?? (() => {}),
      clock: options.clock,
    };
  }

  /** Result of the last completed load. */
  get report(): LoadReport {
    return this.current;
  }

  /**
   * Loads a model set, replacing what was loaded before. Never rejects: every
   * problem ends up in the report. A newer call supersedes an older one still
   * in flight, so a slow load can't overwrite a later choice. `null` unloads.
   */
  async load(modelSet: string | null): Promise<LoadReport> {
    const gen = ++this.generation;
    if (modelSet === null) {
      this.commit(gen, new Map(), EMPTY_REPORT);
      return this.current;
    }
    const models = new Map<string, Loaded>();
    const entries: ModelReportEntry[] = [];
    let setProblem: string | null = null;

    const list = await this.readSet(modelSet).catch((e: unknown) => {
      setProblem = e instanceof Error ? e.message : String(e);
      return null;
    });
    for (const entry of list ?? []) {
      if (models.has(entry.modelId) || entries.some((x) => x.modelId === entry.modelId)) {
        entries.push(this.reject(entry.modelId, 'duplicate', `listed more than once in set '${modelSet}'`));
        continue;
      }
      try {
        const loaded = await this.loadOne(entry.modelId, entry.manifest, entry.payload);
        if (this.slow.has(entry.modelId)) {
          entries.push(this.reject(entry.modelId, 'slow', 'disabled this session: over its time budget', loaded.manifest.version));
          continue;
        }
        models.set(entry.modelId, loaded);
        entries.push({ modelId: entry.modelId, status: 'ok', detail: '', version: loaded.manifest.version });
      } catch (e) {
        const r = e instanceof Rejected ? e : new Rejected('evaluator-error', String((e as Error)?.message ?? e));
        entries.push(this.reject(entry.modelId, r.problem, r.message));
      }
    }
    if (setProblem) this.opts.log(`[mlee] model set '${modelSet}' unavailable: ${setProblem}`);
    this.commit(gen, models, { modelSet, setProblem, entries });
    return this.current;
  }

  /**
   * The model for `modelId`, or null when it isn't loaded, so the caller uses
   * its fallback (Req 2.3). Call once at run start and keep the reference for
   * the run; with a clock the result is timed for the watchdog.
   */
  get(modelId: string): Evaluator | null {
    if (this.slow.has(modelId)) return null;
    const m = this.models.get(modelId);
    if (!m) return null;
    return this.opts.clock ? m.timed : m.evaluator;
  }

  manifest(modelId: string): ArtifactManifest | null {
    return this.models.get(modelId)?.manifest ?? null;
  }

  /**
   * Closes the current run's timing window (browser watchdog, Req 2.4). Models
   * that averaged over their budget with enough calls are disabled from the
   * next run on and reported as 'slow'. Returns the ids disabled now.
   */
  endRun(): string[] {
    const disabled: string[] = [];
    for (const [id, m] of this.models) {
      const { calls, totalMs } = m.timing;
      m.timing.calls = 0;
      m.timing.totalMs = 0;
      if (calls < WATCHDOG_MIN_CALLS || this.slow.has(id)) continue;
      const avgMicros = (totalMs / calls) * 1000;
      const budget = this.opts.budgets[m.manifest.kind].micros;
      if (avgMicros > budget) {
        this.slow.add(id);
        disabled.push(id);
        this.opts.log(
          `[mlee] model '${id}' disabled from the next run: ${avgMicros.toFixed(1)} µs average > ${budget} µs budget`,
        );
      }
    }
    if (disabled.length > 0) {
      this.current = {
        ...this.current,
        entries: this.current.entries.map((e) =>
          disabled.includes(e.modelId) ? { ...e, status: 'slow', detail: 'over its time budget' } : e,
        ),
      };
    }
    return disabled;
  }

  /** Short state line for the AI debug overlay. */
  summary(): string {
    const r = this.current;
    if (r.modelSet === null) return 'none loaded (rule fallbacks)';
    if (r.setProblem) return `${r.modelSet}: unavailable (rule fallbacks)`;
    const ok = r.entries.filter((e) => e.status === 'ok').length;
    const bad = r.entries.filter((e) => e.status !== 'ok');
    const tail = bad.length ? `, fallback: ${bad.map((e) => `${e.modelId} (${e.status})`).join(', ')}` : '';
    return `${r.modelSet}: ${ok}/${r.entries.length} ok${tail}`;
  }

  // -------------------------------------------------------------------------

  private commit(gen: number, models: Map<string, Loaded>, report: LoadReport): void {
    if (gen !== this.generation) return; // superseded by a newer load
    this.models = models;
    this.current = report;
  }

  private reject(modelId: string, problem: ModelProblem, detail: string, version?: string): ModelReportEntry {
    this.opts.log(`[mlee] model '${modelId}' not loaded (${problem}): ${detail}`);
    return { modelId, status: problem, detail, version };
  }

  private async readText(path: string, what: string): Promise<{ text: string; bytes: Uint8Array }> {
    let text: string;
    try {
      text = await this.opts.source.readText(path);
    } catch (e) {
      throw new Rejected('unreadable', `${what} '${path}' could not be read (${(e as Error)?.message ?? e})`);
    }
    if (typeof text !== 'string') throw new Rejected('unreadable', `${what} '${path}' is not text`);
    const bytes = utf8Bytes(text);
    if (bytes.length > MAX_ARTIFACT_BYTES) {
      throw new Rejected('too-large', `${what} '${path}' is ${bytes.length} bytes (max ${MAX_ARTIFACT_BYTES})`);
    }
    return { text, bytes };
  }

  private async readSet(modelSet: string): Promise<Array<{ modelId: string; manifest: string; payload: string }>> {
    const { text } = await this.readText(INDEX_PATH, 'index');
    const index = parseJson(text, 'index');
    const errors = validate(ARTIFACT_SCHEMA, 'index', index);
    if (errors.length) throw new Error(`index.json is invalid: ${errors[0]}`);
    const sets = (index as { sets: Record<string, { models: Array<{ modelId: string; manifest: string; payload: string }> }> }).sets;
    if (!Object.prototype.hasOwnProperty.call(sets, modelSet)) throw new Error(`set '${modelSet}' is not in index.json`);
    return sets[modelSet].models;
  }

  private async loadOne(modelId: string, manifestPath: string, payloadPath: string): Promise<Loaded> {
    const o = this.opts;
    // 1. Manifest.
    const manifestRaw = parseJson((await this.readText(manifestPath, 'manifest')).text, 'manifest');
    const mErrors = validate(ARTIFACT_SCHEMA, 'manifest', manifestRaw);
    if (mErrors.length) throw new Rejected('bad-manifest', mErrors.slice(0, 3).join('; '));
    const manifest = manifestRaw as ArtifactManifest;
    if (manifest.modelId !== modelId) {
      throw new Rejected('id-mismatch', `index lists '${modelId}' but the manifest says '${manifest.modelId}'`);
    }
    // 2. Model API.
    if (!isModelApiCompatible(o.modelApi, manifest.modelApi)) {
      throw new Rejected('model-api', `exported for model API ${manifest.modelApi}, the game implements ${o.modelApi}`);
    }
    // 3. Feature schema must equal what the game computes, field order included.
    const fs = manifest.featureSchema;
    const known = o.features.find((f) => f.name === fs.name);
    if (!known) throw new Rejected('feature-schema', `the game has no feature set '${fs.name}'`);
    if (known.version !== fs.version || !sameFields(known.fields, fs.fields)) {
      throw new Rejected(
        'feature-schema',
        `'${fs.name}' v${fs.version} with ${fs.fields.length} fields doesn't match the game's v${known.version} with ${known.fields.length} fields`,
      );
    }
    // 4. Checksum of the payload bytes.
    const payloadFile = await this.readText(payloadPath, 'payload');
    const digest = sha256Bytes(payloadFile.bytes);
    if (digest !== manifest.sha256) {
      throw new Rejected('checksum', `payload SHA-256 ${digest.slice(0, 12)}… ≠ manifest ${manifest.sha256.slice(0, 12)}…`);
    }
    // 5. Declared cost.
    const budget = o.budgets[manifest.kind];
    if (manifest.costOps > budget.costOps) {
      throw new Rejected('cost', `costOps ${manifest.costOps} > budget ${budget.costOps} for ${manifest.kind}`);
    }
    // 6. Payload format.
    const payload = parseJson(payloadFile.text, 'payload');
    const pErrors = validate(ARTIFACT_SCHEMA, 'payload', payload);
    if (pErrors.length) throw new Rejected('bad-payload', pErrors.slice(0, 3).join('; '));
    const payloadKind = (payload as { kind: string }).kind;
    if (payloadKind !== manifest.kind) {
      throw new Rejected('kind-mismatch', `manifest kind '${manifest.kind}', payload kind '${payloadKind}'`);
    }
    // 7. Evaluator.
    const factory = o.factories[manifest.kind];
    if (!factory) throw new Rejected('no-evaluator', `no evaluator for kind '${manifest.kind}'`);
    let evaluator: Evaluator;
    try {
      evaluator = factory(payload, manifest);
    } catch (e) {
      throw new Rejected('evaluator-error', (e as Error)?.message ?? String(e));
    }
    if (evaluator.inputSize !== fs.fields.length || evaluator.outputSize !== manifest.outputs.length) {
      throw new Rejected(
        'shape',
        `evaluator is ${evaluator.inputSize}→${evaluator.outputSize}, manifest is ${fs.fields.length}→${manifest.outputs.length}`,
      );
    }
    if (!(evaluator.costOps <= budget.costOps)) {
      throw new Rejected('cost', `payload costs ${evaluator.costOps} ops > budget ${budget.costOps} for ${manifest.kind}`);
    }

    const timing: Timing = { calls: 0, totalMs: 0 };
    const clock = o.clock;
    // The timed wrapper inherits from the evaluator so kind-specific extras
    // (e.g. linear-ts `createPosterior`) stay reachable; only `evaluate` is timed.
    let timed: Evaluator = evaluator;
    if (clock) {
      const wrapper = Object.create(evaluator) as { -readonly [K in keyof Evaluator]: Evaluator[K] };
      wrapper.evaluate = (input, out) => {
        const t0 = clock();
        evaluator.evaluate(input, out);
        timing.totalMs += clock() - t0;
        timing.calls++;
      };
      timed = wrapper;
    }
    return { manifest, evaluator, timed, timing };
  }
}
