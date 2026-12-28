/**
 * Run_Config derivation (living-ecosystem-engine Req 1.2, 1.3).
 *
 * `deriveRunConfig` is the only place a RunConfig is built. The game calls it
 * before every `sim.restart()`; the headless runner calls it for bot runs.
 */
import { MLEE } from '../data/mlee';
import {
  DISABLED_RUN_CONFIG,
  isCompetitive,
  type AiMode,
  type GameRunMode,
  type RunConfig,
} from './contracts';

export interface RunConfigFlags {
  /** Dev override of the AI mode (`?ai=` in dev builds, `--ai` in the headless runner). */
  readonly ai?: AiMode;
  /** Artifact set to load; null or absent means rule-based fallbacks only. */
  readonly modelSet?: string | null;
}

function configFor(mode: AiMode, competitive: boolean, modelSet: string | null): RunConfig {
  if (mode === 'disabled') return { ...DISABLED_RUN_CONFIG, competitive };
  const adaptive = mode === 'adaptive';
  return Object.freeze({
    mode,
    competitive,
    telemetry: true,
    playerAdaptation: adaptive,
    evolutionApply: adaptive,
    evolutionUpdate: adaptive,
    encounterDirector: adaptive,
    learnedTactics: adaptive,
    // The threat model starts in shadow mode and only goes live after its
    // shadow report is reviewed (Req 10.5, task 21.4).
    threatModel: 'shadow',
    modelSet,
  });
}

/**
 * Builds the frozen per-run config.
 * - Normal runs use the dev override if given, else `MLEE.defaultNormalMode`.
 * - Competitive runs are never adaptive (Req 1.3): an `adaptive` override is
 *   lowered to `observe`, which records data but can't change gameplay. With no
 *   override they are `disabled`. Either way the World_State stays frozen.
 */
export function deriveRunConfig(runMode: GameRunMode, flags: RunConfigFlags = {}): RunConfig {
  const competitive = isCompetitive(runMode);
  const modelSet = flags.modelSet ?? null;
  if (competitive) {
    const mode: AiMode = flags.ai === 'adaptive' || flags.ai === 'observe' ? 'observe' : 'disabled';
    return Object.freeze(configFor(mode, true, modelSet));
  }
  return Object.freeze(configFor(flags.ai ?? MLEE.defaultNormalMode, false, modelSet));
}
