/**
 * MLEE hooks the Sim calls each step (living-ecosystem-engine design "Frame flow").
 *
 * The Sim owns three systems (aiObserve, encounter, tactic) that are always in
 * the system list. Each checks its RunConfig flag and, if on, calls the matching
 * hook on `ctx.ai`. MleeRuntime builds the hooks for each run; until a layer
 * exists its hook is a no-op, so the systems cost one flag check per step.
 *
 * Hooks may read Sim state and write only MLEE-owned state (`state.ai`, the
 * MLEE enemy fields added in later tasks). Randomness must come from
 * `state.rng.ai`; the `spawn`, `drops` and `upgrades` streams are off limits.
 */
import type { SimContext } from '../sim/SimContext';

export interface SimAiHooks {
  /** After player movement: telemetry features, profiler window, threat score (P2, P5). */
  observe(ctx: SimContext, dt: number): void;
  /** Before spawning: Encounter_Director chooses intents and spawn weights (P7). */
  encounter(ctx: SimContext, dt: number): void;
  /** Before enemy AI: tactic selection for elites, witches and the boss (P7, P9). */
  tactics(ctx: SimContext, dt: number): void;
}

function noop(): void {
  // Layer not built yet, or switched off for this run.
}

/** Hooks that do nothing. The Sim uses these until a runtime provides real ones. */
export const NULL_AI_HOOKS: SimAiHooks = Object.freeze({ observe: noop, encounter: noop, tactics: noop });
