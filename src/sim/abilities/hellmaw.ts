/**
 * Hellmaw mutation (flame; living-ecosystem-engine task 6.3, Req 3.2–3.3).
 *
 * Recipe: Ember Lung 3 + Fangs 2. The fang fan ignites its targets: every
 * fang dart fired while Hellmaw is owned sets the enemies it hits burning for
 * HELLMAW_BURN_SEC at HELLMAW_BURN_DPS × damage stat. The dart's hit stays
 * Fangs' (physical); the burn is Hellmaw's own (flame), so both sources show
 * up in damage attribution.
 *
 * Implementation: Fangs doesn't know about Hellmaw. MutationAbilitySystem runs
 * after AbilitySystem in the same step, so this tick finds the darts Fangs just
 * fired (player side, Fangs' source, no burn yet) and gives them a burn, which
 * ProjectileSystem applies on hit.
 */
import { PROJECTILE_SIDE } from '../RunState';
import type { SimContext } from '../SimContext';
import { clampStats } from '../StatCaps';
import type { MutationAbilityRuntime } from '../systems/MutationAbilitySystem';

export const HELLMAW_ABILITY_ID = 'hellmaw';
/** Burn damage per second at damage stat ×1. */
export const HELLMAW_BURN_DPS = 6;
export const HELLMAW_BURN_SEC = 2.5;

/** Damage source of the burns: this mutation's ability-table index. */
export function hellmawSource(ctx: SimContext): number {
  return ctx.abilities.sourceOf(HELLMAW_ABILITY_ID);
}

/** Number of darts ignited since the last reset (tests/debug). */
const IGNITED = new WeakMap<SimContext, { count: number }>();

function counter(ctx: SimContext): { count: number } {
  let c = IGNITED.get(ctx);
  if (c === undefined) {
    c = { count: 0 };
    IGNITED.set(ctx, c);
  }
  return c;
}

export function hellmawIgnitedCount(ctx: SimContext): number {
  return counter(ctx).count;
}

export function resetHellmaw(ctx: SimContext): void {
  counter(ctx).count = 0;
}

export const hellmaw: MutationAbilityRuntime = {
  tick(ctx) {
    const s = ctx.state;
    const fangsSource = ctx.abilities.sourceOf('fangs');
    if (fangsSource === 255 || !s.build.parts.has('fangs')) return;
    const src = hellmawSource(ctx);
    const stats = clampStats(s.player.stats, s.config.balance.caps);
    const dps = HELLMAW_BURN_DPS * stats.damage;
    const pr = s.projectiles;
    const ids = pr.pool.activeIds;
    const c = counter(ctx);
    for (let k = 0; k < pr.count; k++) {
      const id = ids[k];
      if (pr.side[id] !== PROJECTILE_SIDE.PLAYER || pr.ability[id] !== fangsSource || pr.burnDps[id] > 0) continue;
      pr.burnDps[id] = dps;
      pr.burnSec[id] = HELLMAW_BURN_SEC;
      pr.burnSource[id] = src;
      c.count++;
    }
  },
};
