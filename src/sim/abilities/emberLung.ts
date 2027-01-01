/**
 * Ember Lung (aoe, flame; living-ecosystem-engine task 6.3, Req 3.2–3.3).
 *
 * Every `cooldown` s breathes a cone of fire along the Auto_Aim direction:
 * `range` long, `spread` degrees wide. Every alive enemy whose body touches
 * the cone takes `damage` and starts burning for `duration` s at
 * `damage × EMBER_BURN_DPS_PER_DAMAGE` per second (see BurnSystem: one burn
 * per enemy, refreshed, never stacked).
 *
 * Data slots: 0 cone visual time left, 1 cone angle (rad), 2 range, 3 spread (rad).
 */
import type { AbilityParams } from '../../data/bodyParts';
import { EventType } from '../EventBus';
import type { MutVec2 } from '../math';
import type { SimContext } from '../SimContext';
import { applyBurn } from '../systems/BurnSystem';
import { autoAim } from './autoAim';
import type { AbilityRuntime } from './types';
import { ABILITY_DATA_SLOTS, getAbilityState } from './types';

export const EMBER_DEFAULT_RANGE = 150;
export const EMBER_DEFAULT_SPREAD_DEG = 50;
export const EMBER_DEFAULT_BURN_SEC = 2;
/** Burn damage per second, as a fraction of the cone's hit damage. */
export const EMBER_BURN_DPS_PER_DAMAGE = 0.5;
/** How long the cone visual shows. */
export const EMBER_CONE_VISUAL_SEC = 0.3;

const S_VIS_LEFT = 0;
const S_ANGLE = 1;
const S_RANGE = 2;
const S_SPREAD = 3;

const aim: MutVec2 = { x: 1, y: 0 };

export interface EmberConeView {
  active: boolean;
  /** Direction of the cone's axis (rad). */
  angle: number;
  range: number;
  /** Full cone width (rad). */
  spread: number;
  /** Visual progress 0..1. */
  t01: number;
}

const coneView: EmberConeView = { active: false, angle: 0, range: 0, spread: 0, t01: 0 };

/** Latest cone of the part, for rendering. Reused object; copy it to keep it. */
export function emberLungCone(ctx: SimContext, partIndex: number, out: EmberConeView = coneView): EmberConeView {
  const data = getAbilityState(ctx).data;
  const base = partIndex * ABILITY_DATA_SLOTS;
  const left = data[base + S_VIS_LEFT];
  out.active = left > 0;
  out.angle = data[base + S_ANGLE];
  out.range = data[base + S_RANGE];
  out.spread = data[base + S_SPREAD];
  out.t01 = out.active ? 1 - left / EMBER_CONE_VISUAL_SEC : 0;
  return out;
}

/**
 * True when a circle (dx, dy, r) relative to the cone's apex overlaps the cone
 * of unit axis (ax, ay), length `range` and half-angle with cosine `cosHalf`.
 * Uses the circle's centre angle widened by its radius, which is exact enough
 * for gameplay and cheap.
 */
export function inCone(dx: number, dy: number, r: number, ax: number, ay: number, range: number, cosHalf: number, halfAngle: number): boolean {
  const d2 = dx * dx + dy * dy;
  const reach = range + r;
  if (d2 > reach * reach) return false;
  const d = Math.sqrt(d2);
  if (d <= r) return true; // touching the apex
  const cos = (dx * ax + dy * ay) / d;
  if (cos >= cosHalf) return true;
  // Widen the half-angle by the angle the body subtends at this distance.
  const widen = Math.asin(Math.min(1, r / d));
  return cos >= Math.cos(Math.min(Math.PI, halfAngle + widen));
}

function breathe(ctx: SimContext, partIndex: number, params: AbilityParams, base: number): void {
  const s = ctx.state;
  const p = s.player;
  const e = s.enemies;
  const range = Math.max(0, params.range ?? EMBER_DEFAULT_RANGE);
  const spread = ((params.spread ?? EMBER_DEFAULT_SPREAD_DEG) * Math.PI) / 180;
  const half = spread / 2;
  const cosHalf = Math.cos(half);
  const burnSec = Math.max(0, params.duration ?? EMBER_DEFAULT_BURN_SEC);
  const burnDps = params.damage * EMBER_BURN_DPS_PER_DAMAGE;
  const family = ctx.abilities.familyOf(partIndex);

  autoAim(ctx, range, aim);
  const out = ctx.scratch;
  const n = ctx.enemyHash.queryRadius(p.x, p.y, range + 40, out);
  for (let k = 0; k < n; k++) {
    const id = out[k];
    if (!e.isAlive(id)) continue;
    if (!inCone(e.x[id] - p.x, e.y[id] - p.y, e.radius[id], aim.x, aim.y, range, cosHalf, half)) continue;
    ctx.damage.push(id, params.damage, partIndex, family);
    applyBurn(s, id, burnDps, burnSec, partIndex);
  }

  s.events.push(EventType.abilityFired, partIndex, family);
  const data = getAbilityState(ctx).data;
  data[base + S_VIS_LEFT] = EMBER_CONE_VISUAL_SEC;
  data[base + S_ANGLE] = Math.atan2(aim.y, aim.x);
  data[base + S_RANGE] = range;
  data[base + S_SPREAD] = spread;
}

export const emberLung: AbilityRuntime = {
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
    breathe(ctx, partIndex, params, base);
    const interval = Math.max(0.05, params.cooldown ?? 1);
    s.cooldown[partIndex] += interval;
    if (s.cooldown[partIndex] <= 0) s.cooldown[partIndex] = interval;
  },
};
