/**
 * Burn: flame damage over time (living-ecosystem-engine task 6.3, Req 3.2).
 *
 * An enemy has at most one burn. Applying a burn to a burning enemy refreshes
 * it: the time left becomes the longer of the two, the damage per second the
 * stronger of the two (which also takes that burn's source). So burns never
 * stack past one.
 *
 * Every BURN_TICK_SEC of burning the system queues `dps × BURN_TICK_SEC` of
 * damage with the burn's source and that source's family (flame), so it goes
 * through resistance, the view boost and kill handling like any other hit.
 * The first tick comes BURN_TICK_SEC after a fresh burn starts.
 */
import type { RunState } from '../RunState';
import type { System } from '../SimContext';

export const BURN_TICK_SEC = 0.5;

/** Sets or refreshes the burn on enemy `id`. Ignores dead enemies and non-positive values. */
export function applyBurn(state: RunState, id: number, dps: number, seconds: number, source: number): void {
  const e = state.enemies;
  if (!e.isAlive(id) || !(dps > 0) || !(seconds > 0)) return;
  if (!(e.burnTimer[id] > 0)) {
    e.burnTick[id] = BURN_TICK_SEC;
    e.burnDps[id] = 0;
  }
  if (seconds > e.burnTimer[id]) e.burnTimer[id] = seconds;
  if (dps >= e.burnDps[id]) {
    e.burnDps[id] = dps;
    e.burnSource[id] = source;
  }
}

export const burnSystem: System = (ctx, dt) => {
  const state = ctx.state;
  if (state.outcome !== null) return;
  const e = state.enemies;
  const ids = e.pool.activeIds;
  for (let k = 0; k < e.count; k++) {
    const id = ids[k];
    if (!(e.burnTimer[id] > 0)) continue;
    e.burnTimer[id] -= dt;
    e.burnTick[id] -= dt;
    if (e.burnTick[id] <= 0) {
      e.burnTick[id] += BURN_TICK_SEC;
      if (e.burnTick[id] <= 0) e.burnTick[id] = BURN_TICK_SEC;
      const src = e.burnSource[id];
      ctx.damage.push(id, e.burnDps[id] * BURN_TICK_SEC, src, ctx.abilities.familyOf(src));
    }
    if (e.burnTimer[id] <= 0) {
      e.burnTimer[id] = 0;
      e.burnDps[id] = 0;
    }
  }
};
