/**
 * Rime Gland (aoe, frost; living-ecosystem-engine task 6.4, Req 3.2–3.3).
 *
 * Every `cooldown` s releases a frost nova around the player: every alive
 * enemy whose body is within `radius` takes `damage` and is chilled, which is
 * the existing movement slow: slowAmt = max(current, slow),
 * slowTimer = max(current, duration). EnemyAISystem counts the timer down.
 *
 * Data slots: 0 nova visual time left, 1 nova radius.
 */
import { EventType } from '../EventBus';
import type { SimContext } from '../SimContext';
import type { AbilityRuntime } from './types';
import { ABILITY_DATA_SLOTS, getAbilityState } from './types';

export const RIME_DEFAULT_RADIUS = 110;
export const RIME_DEFAULT_SLOW = 0.3;
export const RIME_DEFAULT_CHILL_SEC = 1.5;
/** How long the nova visual shows. */
export const RIME_NOVA_VISUAL_SEC = 0.4;

const S_VIS_LEFT = 0;
const S_RADIUS = 1;

/** Chills enemy `id`: the stronger slow and the longer time win (same rule as Swamp Gut). */
export function chill(ctx: SimContext, id: number, slow: number, seconds: number): void {
  const e = ctx.state.enemies;
  if (slow > 0) {
    e.slowAmt[id] = Math.max(e.slowAmt[id], Math.min(1, slow));
    e.slowTimer[id] = Math.max(e.slowTimer[id], seconds);
  }
}

export interface RimeNovaView {
  active: boolean;
  radius: number;
  /** Visual progress 0..1. */
  t01: number;
}

const novaView: RimeNovaView = { active: false, radius: 0, t01: 0 };

/** Latest nova of the part, for rendering. Reused object; copy it to keep it. */
export function rimeGlandNova(ctx: SimContext, partIndex: number, out: RimeNovaView = novaView): RimeNovaView {
  const data = getAbilityState(ctx).data;
  const base = partIndex * ABILITY_DATA_SLOTS;
  const left = data[base + S_VIS_LEFT];
  out.active = left > 0;
  out.radius = data[base + S_RADIUS];
  out.t01 = out.active ? 1 - left / RIME_NOVA_VISUAL_SEC : 0;
  return out;
}

export const rimeGland: AbilityRuntime = {
  onEquip(ctx, partIndex) {
    const s = getAbilityState(ctx);
    s.cooldown[partIndex] = 0;
    const base = partIndex * ABILITY_DATA_SLOTS;
    s.data.fill(0, base, base + ABILITY_DATA_SLOTS);
  },
  onLevel() {
    // All level effects come from params.
  },
  tick(ctx, dt, partIndex, params) {
    const base = partIndex * ABILITY_DATA_SLOTS;
    const s = getAbilityState(ctx);
    if (s.data[base + S_VIS_LEFT] > 0) s.data[base + S_VIS_LEFT] = Math.max(0, s.data[base + S_VIS_LEFT] - dt);
    s.cooldown[partIndex] -= dt;
    if (s.cooldown[partIndex] > 0) return;

    const p = ctx.state.player;
    const e = ctx.state.enemies;
    const radius = Math.max(0, params.radius ?? RIME_DEFAULT_RADIUS);
    const slow = Math.min(1, Math.max(0, params.slow ?? RIME_DEFAULT_SLOW));
    const seconds = Math.max(0, params.duration ?? RIME_DEFAULT_CHILL_SEC);
    const family = ctx.abilities.familyOf(partIndex);
    const out = ctx.scratch;
    const n = ctx.enemyHash.queryRadius(p.x, p.y, radius + 40, out);
    for (let k = 0; k < n; k++) {
      const id = out[k];
      if (!e.isAlive(id)) continue;
      const dx = e.x[id] - p.x;
      const dy = e.y[id] - p.y;
      const r = radius + e.radius[id];
      if (dx * dx + dy * dy > r * r) continue;
      chill(ctx, id, slow, seconds);
      ctx.damage.push(id, params.damage, partIndex, family);
    }
    s.data[base + S_VIS_LEFT] = RIME_NOVA_VISUAL_SEC;
    s.data[base + S_RADIUS] = radius;
    ctx.state.events.push(EventType.abilityFired, partIndex, family);

    const interval = Math.max(0.05, params.cooldown ?? 1);
    s.cooldown[partIndex] += interval;
    if (s.cooldown[partIndex] <= 0) s.cooldown[partIndex] = interval;
  },
};
