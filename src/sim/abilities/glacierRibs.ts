/**
 * Glacier Ribs mutation (frost; living-ecosystem-engine task 6.4, Req 3.2–3.3).
 *
 * Recipe: Rime Gland 3 + Ribcage 2. The orbiting bones leave frost shards:
 * every GLACIER_DROP_INTERVAL s a shard appears where each Ribcage bone is.
 * A shard lasts GLACIER_SHARD_SEC. Every GLACIER_PULSE_SEC all live shards
 * pulse: enemies whose body touches a shard take GLACIER_SHARD_DAMAGE ×
 * damage stat (frost, Glacier Ribs' source) and are chilled (slow
 * GLACIER_CHILL_SLOW for GLACIER_CHILL_SEC). At most GLACIER_MAX_SHARDS live
 * at once; a new shard replaces the oldest.
 *
 * Ribcage's code is unchanged: MutationAbilitySystem runs after AbilitySystem,
 * so the bone positions read here are this step's.
 */
import type { SimContext } from '../SimContext';
import { clampStats } from '../StatCaps';
import type { MutationAbilityRuntime } from '../systems/MutationAbilitySystem';
import { chill } from './rimeGland';
import { ribcageBonePositions } from './ribcage';

export const GLACIER_ABILITY_ID = 'glacier_ribs';
export const GLACIER_DROP_INTERVAL = 0.8;
export const GLACIER_SHARD_SEC = 2.4;
export const GLACIER_PULSE_SEC = 0.5;
export const GLACIER_SHARD_RADIUS = 20;
export const GLACIER_SHARD_DAMAGE = 4;
export const GLACIER_CHILL_SLOW = 0.35;
export const GLACIER_CHILL_SEC = 0.6;
export const GLACIER_MAX_SHARDS = 32;

interface GlacierRecord {
  ribIdx: number;
  dropTimer: number;
  pulseTimer: number;
  /** Ring buffer of shards: x, y, seconds left. */
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly left: Float32Array;
  next: number;
  /** Shards dropped since the last reset (tests/debug). */
  dropped: number;
  readonly bones: number[];
}

const RECORDS = new WeakMap<SimContext, GlacierRecord>();

function record(ctx: SimContext): GlacierRecord {
  let r = RECORDS.get(ctx);
  if (r === undefined) {
    r = {
      ribIdx: ctx.state.config.bodyParts.findIndex((p) => p.id === 'ribcage'),
      dropTimer: 0,
      pulseTimer: GLACIER_PULSE_SEC,
      x: new Float32Array(GLACIER_MAX_SHARDS),
      y: new Float32Array(GLACIER_MAX_SHARDS),
      left: new Float32Array(GLACIER_MAX_SHARDS),
      next: 0,
      dropped: 0,
      bones: [],
    };
    RECORDS.set(ctx, r);
  }
  return r;
}

/** Damage source of the shards: this mutation's ability-table index. */
export function glacierSource(ctx: SimContext): number {
  return ctx.abilities.sourceOf(GLACIER_ABILITY_ID);
}

/**
 * Writes live shards as [x0, y0, t01_0, x1, y1, t01_1, …] into `out` (t01 = age
 * 0..1) and returns the count, for rendering.
 */
export function glacierShards(ctx: SimContext, out: number[]): number {
  const r = record(ctx);
  let n = 0;
  out.length = 0;
  for (let i = 0; i < GLACIER_MAX_SHARDS; i++) {
    if (!(r.left[i] > 0)) continue;
    out.push(r.x[i], r.y[i], 1 - r.left[i] / GLACIER_SHARD_SEC);
    n++;
  }
  return n;
}

export function glacierDroppedCount(ctx: SimContext): number {
  return record(ctx).dropped;
}

export function resetGlacierRibs(ctx: SimContext): void {
  const r = record(ctx);
  r.dropTimer = 0;
  r.pulseTimer = GLACIER_PULSE_SEC;
  r.left.fill(0);
  r.next = 0;
  r.dropped = 0;
}

function pulse(ctx: SimContext, r: GlacierRecord): void {
  const s = ctx.state;
  const e = s.enemies;
  const stats = clampStats(s.player.stats, s.config.balance.caps);
  const damage = GLACIER_SHARD_DAMAGE * stats.damage;
  const src = glacierSource(ctx);
  const family = ctx.abilities.familyOf(src);
  const out = ctx.scratch;
  for (let i = 0; i < GLACIER_MAX_SHARDS; i++) {
    if (!(r.left[i] > 0)) continue;
    const n = ctx.enemyHash.queryRadius(r.x[i], r.y[i], GLACIER_SHARD_RADIUS + 40, out);
    for (let k = 0; k < n; k++) {
      const id = out[k];
      if (!e.isAlive(id)) continue;
      const dx = e.x[id] - r.x[i];
      const dy = e.y[id] - r.y[i];
      const rr = GLACIER_SHARD_RADIUS + e.radius[id];
      if (dx * dx + dy * dy > rr * rr) continue;
      chill(ctx, id, GLACIER_CHILL_SLOW, GLACIER_CHILL_SEC);
      ctx.damage.push(id, damage, src, family);
    }
  }
}

export const glacierRibs: MutationAbilityRuntime = {
  tick(ctx, dt) {
    const r = record(ctx);
    for (let i = 0; i < GLACIER_MAX_SHARDS; i++) if (r.left[i] > 0) r.left[i] = Math.max(0, r.left[i] - dt);

    // Drop shards at the bones (needs Ribcage to be owned and to have ticked).
    r.dropTimer -= dt;
    if (r.dropTimer <= 0 && r.ribIdx >= 0 && ctx.state.build.parts.has('ribcage')) {
      r.dropTimer += GLACIER_DROP_INTERVAL;
      if (r.dropTimer <= 0) r.dropTimer = GLACIER_DROP_INTERVAL;
      const count = ribcageBonePositions(ctx, r.ribIdx, r.bones);
      for (let k = 0; k < count; k++) {
        const i = r.next;
        r.next = (r.next + 1) % GLACIER_MAX_SHARDS;
        r.x[i] = r.bones[2 * k];
        r.y[i] = r.bones[2 * k + 1];
        r.left[i] = GLACIER_SHARD_SEC;
        r.dropped++;
      }
    }

    r.pulseTimer -= dt;
    if (r.pulseTimer > 0) return;
    r.pulseTimer += GLACIER_PULSE_SEC;
    if (r.pulseTimer <= 0) r.pulseTimer = GLACIER_PULSE_SEC;
    pulse(ctx, r);
  },
};
