/**
 * MLEE contracts (living-ecosystem-engine Req 1.1).
 *
 * Every MLEE type the Sim, the game layer, the headless runner and the model
 * registry share lives here, so the layers agree on one definition. This module
 * is types plus a few frozen constants: no Phaser, no DOM, no game-layer imports.
 */

// ---------------------------------------------------------------------------
// Run modes and AI modes
// ---------------------------------------------------------------------------

/**
 * Kind of run the game is playing. Defined here (not in the game layer) so
 * `src/ai` never imports `src/game`; `Session.RunMode` re-exports it.
 */
export type GameRunMode = 'normal' | 'daily-ranked' | 'daily-practice' | 'challenge' | 'duel';

/** Run modes that must stay fair: baseline AI, frozen world (Req 1.3). */
export const COMPETITIVE_RUN_MODES: readonly GameRunMode[] = ['daily-ranked', 'daily-practice', 'challenge', 'duel'];

export function isCompetitive(runMode: GameRunMode): boolean {
  return COMPETITIVE_RUN_MODES.includes(runMode);
}

/**
 * How MLEE behaves in a run:
 * - `disabled`: the baseline game, no MLEE work at all.
 * - `observe`: telemetry and shadow models only; no gameplay effect.
 * - `adaptive`: decisions affect gameplay.
 */
export type AiMode = 'disabled' | 'observe' | 'adaptive';
export const AI_MODES: readonly AiMode[] = ['disabled', 'observe', 'adaptive'];

export function isAiMode(value: unknown): value is AiMode {
  return typeof value === 'string' && (AI_MODES as readonly string[]).includes(value);
}

/** Where the Threat_Score comes from. Only the Encounter_Director reads it (Req 10.6). */
export type ThreatModelMode = 'off' | 'shadow' | 'live';

/**
 * Per-run AI settings (Run_Config). Derived from the run mode by
 * `deriveRunConfig` before every `sim.restart()` (Req 1.2) and frozen for the
 * whole run. Flags marked "gameplay" change what the player experiences and
 * are always false in competitive runs.
 */
export interface RunConfig {
  readonly mode: AiMode;
  /** Daily ranked/practice, challenge or duel. */
  readonly competitive: boolean;
  /** Record telemetry for this run. No gameplay effect. */
  readonly telemetry: boolean;
  /** Gameplay: decisions may use the Player_Profile, and the profile is updated at run end. */
  readonly playerAdaptation: boolean;
  /** Gameplay: enemies spawn with their species genomes. */
  readonly evolutionApply: boolean;
  /** Runs the evolution step at run end. False means the World_State is frozen. */
  readonly evolutionUpdate: boolean;
  /** Gameplay: the Encounter_Director may weight spawns. */
  readonly encounterDirector: boolean;
  /** Gameplay: elites, witches and the boss choose tactics (utility or learned policy). */
  readonly learnedTactics: boolean;
  /** `live` is gameplay (it feeds the director); `shadow` only logs. */
  readonly threatModel: ThreatModelMode;
  /** Artifact set id from `public/models/index.json`, or null for rule-based fallbacks only. */
  readonly modelSet: string | null;
}

/** The flags in RunConfig that change gameplay. Competitive runs keep all of them off. */
export const GAMEPLAY_FLAGS = [
  'playerAdaptation',
  'evolutionApply',
  'evolutionUpdate',
  'encounterDirector',
  'learnedTactics',
] as const satisfies readonly (keyof RunConfig)[];

/** Baseline game: nothing MLEE runs. Used by the Sim until a config is set. */
export const DISABLED_RUN_CONFIG: RunConfig = Object.freeze({
  mode: 'disabled',
  competitive: false,
  telemetry: false,
  playerAdaptation: false,
  evolutionApply: false,
  evolutionUpdate: false,
  encounterDirector: false,
  learnedTactics: false,
  threatModel: 'off',
  modelSet: null,
});

/** True when the config can change gameplay compared with the baseline game. */
export function affectsGameplay(config: RunConfig): boolean {
  return GAMEPLAY_FLAGS.some((k) => config[k]) || config.threatModel === 'live';
}

// ---------------------------------------------------------------------------
// Decisions (what AI returns; the Sim validates and applies them)
// ---------------------------------------------------------------------------

/** High-level enemy decision, executed by existing movement code (Req 15). */
export type Tactic = 'pursue' | 'strafe' | 'flank' | 'retreat' | 'spread' | 'feint' | 'coordinate';
/** Index = numeric code stored in the EnemyStore tactic array. */
export const TACTICS: readonly Tactic[] = ['pursue', 'strafe', 'flank', 'retreat', 'spread', 'feint', 'coordinate'];

export interface TacticDecision {
  readonly tactic: Tactic;
  /** Utility score or policy probability of the chosen tactic. */
  readonly score: number;
  /** Sim time (s) before which the enemy may not switch again (hysteresis). */
  readonly holdUntil: number;
  /** Numeric reason code for telemetry and the debug overlay. */
  readonly reason: number;
}

/** Encounter_Intent ids are defined in config (`src/data/intents.ts`, Req 14.1). */
export type IntentId = string;

export interface IntentDecision {
  readonly intent: IntentId;
  /** Sim time (s) when the intent ends. */
  readonly until: number;
  /** Spawn weight multiplier per enemy type index; 1 = neutral. */
  readonly weights: Float32Array;
}

/** Bounded modifiers a species genome applies over a base enemy at spawn (Req 11.3). */
export interface PhenotypeMods {
  /** Resistance per damage family, in family order. */
  readonly resist: readonly number[];
  readonly hpMult: number;
  readonly speedMult: number;
  readonly sizeMult: number;
  readonly aggression: number;
  readonly cohesion: number;
}

export interface GenomeApplication {
  readonly typeIndex: number;
  readonly variant: number;
  readonly mods: PhenotypeMods;
}

// ---------------------------------------------------------------------------
// Model artifacts (Req 2)
// ---------------------------------------------------------------------------

/**
 * Version of the contract between exported models and the game: evaluator
 * behaviour, payload meaning, and how the game uses model inputs and outputs.
 * Independent of package.json and of RUN release numbers, so deploys and
 * content updates never touch it. Each manifest records the `modelApi` it was
 * exported for, and the registry loads it only when it is compatible
 * (`isModelApiCompatible`).
 *
 * Bump it by hand, in the same commit as the change:
 * - major: the game changes what existing models mean (an evaluator computes
 *   differently, an output is used differently). Every older model is
 *   rejected and must be re-exported.
 * - minor: the game adds something new models may rely on (a payload option,
 *   a model kind). Older models still load; new ones need this game.
 * - patch: fixes that don't change results.
 *
 * Feature schema changes don't need a bump: the registry already requires the
 * exact feature descriptor (name, version, field order).
 */
export const MODEL_API_VERSION = '1.0.0';

export type ModelKind = 'gmm' | 'kmeans' | 'trees' | 'mlp' | 'linear-ts' | 'calibration';
export const MODEL_KINDS: readonly ModelKind[] = ['gmm', 'kmeans', 'trees', 'mlp', 'linear-ts', 'calibration'];

/** Names and order of a model's input vector. The registry rejects a model whose descriptor differs. */
export interface FeatureSchemaRef {
  readonly name: string;
  readonly version: number;
  readonly fields: readonly string[];
}

export interface ArtifactManifest {
  /** e.g. 'profiler', 'threat', 'director', 'elite-policy'. */
  readonly modelId: string;
  /** Semver of the artifact. */
  readonly version: string;
  readonly kind: ModelKind;
  readonly featureSchema: FeatureSchemaRef;
  readonly outputs: readonly string[];
  /** Model API version (semver) the artifact was exported for; see MODEL_API_VERSION. */
  readonly modelApi: string;
  /** SHA-256 (hex) of the canonical payload file. */
  readonly sha256: string;
  /** Static evaluation cost estimate, checked against the budget for its kind. */
  readonly costOps: number;
  readonly trainedOn: { readonly dataset: string; readonly commit: string };
  readonly metrics: Readonly<Record<string, number>>;
}
