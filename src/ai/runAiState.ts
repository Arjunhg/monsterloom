/**
 * Run-scoped MLEE state (living-ecosystem-engine Req 1.5).
 *
 * Lives in `RunState.ai`, so `Sim.restart()` resets it with the rest of the run.
 * Persistent state (Player_Profile, World_State) is deliberately NOT here: it
 * lives in MleeRuntime, outside RunState, so a restart can't reach it.
 *
 * Later tasks add their per-run fields here (profiler window in 16.1, genome
 * tables in 19.2; the pressure accumulator came in 6.2); each must be allocated in
 * createRunAiState and reset in place in resetRunAiState.
 */
import { DISABLED_RUN_CONFIG, type RunConfig } from './contracts';
import { PressureAccumulator } from './evolution/pressure';

/** Length of the recent-intent ring used by the no-repeat rule (Req 14.4). */
export const INTENT_HISTORY = 8;

export interface RunAiState {
  /** Frozen config for this run (set at restart). */
  config: RunConfig;
  /** Spawn weight multiplier per enemy type index; all 1 = baseline spawning. */
  readonly spawnWeights: Float32Array;
  intent: {
    /** Current intent index in config order, −1 = none. */
    id: number;
    /** Sim time (s) the current intent ends. */
    until: number;
    readonly history: Int16Array;
    historyLen: number;
  };
  threat: {
    /** Score the director uses (rule score, or model score when live). */
    score: number;
    /** Model score logged in shadow mode, NaN when no model ran. */
    shadow: number;
    /** Sim time (s) of the last evaluation, −Infinity before the first. */
    lastEval: number;
  };
  /** Steps on which each MLEE system ran its hook this run (debug overlay, tests). */
  hookCalls: { observe: number; encounter: number; tactics: number };
  /** Selection pressure per enemy (type, variant); records unless the AI mode is `disabled`. */
  readonly pressure: PressureAccumulator;
}

export function createRunAiState(enemyTypeCount: number, config: RunConfig = DISABLED_RUN_CONFIG): RunAiState {
  const ai: RunAiState = {
    config,
    spawnWeights: new Float32Array(Math.max(0, enemyTypeCount)),
    intent: { id: -1, until: 0, history: new Int16Array(INTENT_HISTORY), historyLen: 0 },
    threat: { score: 0, shadow: Number.NaN, lastEval: Number.NEGATIVE_INFINITY },
    hookCalls: { observe: 0, encounter: 0, tactics: 0 },
    pressure: new PressureAccumulator(enemyTypeCount),
  };
  resetRunAiState(ai, config);
  return ai;
}

/** Resets in place for a new run (no reallocation, Req 15.3 style). */
export function resetRunAiState(ai: RunAiState, config: RunConfig): void {
  ai.config = config;
  ai.spawnWeights.fill(1);
  ai.intent.id = -1;
  ai.intent.until = 0;
  ai.intent.history.fill(-1);
  ai.intent.historyLen = 0;
  ai.threat.score = 0;
  ai.threat.shadow = Number.NaN;
  ai.threat.lastEval = Number.NEGATIVE_INFINITY;
  ai.hookCalls.observe = 0;
  ai.hookCalls.encounter = 0;
  ai.hookCalls.tactics = 0;
  ai.pressure.reset(config.mode !== 'disabled');
}
