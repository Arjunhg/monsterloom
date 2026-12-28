/**
 * MLEE encounter step (living-ecosystem-engine design, system 5).
 *
 * Runs after Blood Moon and before the SpawnDirector, so spawn weights chosen
 * here apply to this step's spawns. Active only when the run's config enables
 * the Encounter_Director (never in competitive runs, Req 14.7).
 */
import type { System } from '../SimContext';

export const encounterSystem: System = (ctx, dt) => {
  const state = ctx.state;
  const ai = state.ai;
  if (!ai.config.encounterDirector || state.outcome !== null) return;
  ai.hookCalls.encounter++;
  ctx.ai.encounter(ctx, dt);
};
