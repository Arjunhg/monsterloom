/**
 * MLEE tactic step (living-ecosystem-engine design, system 8).
 *
 * Runs after the boss spawn check and before EnemyAISystem, so tactics chosen
 * here steer enemies on the same step. Active only when the run's config
 * enables tactics (never in competitive runs, Req 1.3).
 */
import type { System } from '../SimContext';

export const tacticSystem: System = (ctx, dt) => {
  const state = ctx.state;
  const ai = state.ai;
  if (!ai.config.learnedTactics || state.outcome !== null) return;
  ai.hookCalls.tactics++;
  ctx.ai.tactics(ctx, dt);
};
