/**
 * MLEE observation step (living-ecosystem-engine design, system 3).
 *
 * Runs after the player moves and before Blood Moon and spawning. Active
 * whenever MLEE isn't disabled (observe and adaptive). Calls `ctx.ai.observe`,
 * which computes features and the threat score in later phases. Must not
 * change gameplay state.
 */
import type { System } from '../SimContext';

export const aiObserveSystem: System = (ctx, dt) => {
  const state = ctx.state;
  const ai = state.ai;
  if (ai.config.mode === 'disabled' || state.outcome !== null) return;
  ai.hookCalls.observe++;
  ctx.ai.observe(ctx, dt);
};
