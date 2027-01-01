// Feature: living-ecosystem-engine, task 6.2: family and source through damage resolution, resistance, pressure (Req 3.4, 3.5, 3.8, 12.1)
import { describe, expect, it } from 'vitest';
import { deriveRunConfig } from '../../../src/ai/runConfig';
import { MAX_VARIANTS, PressureAccumulator } from '../../../src/ai/evolution/pressure';
import {
  abilityTable,
  BODY_PARTS,
  FAMILY,
  FAMILY_COUNT,
  GAME_CONFIG,
  MAX_RESIST,
  MUTATIONS,
  NO_SOURCE,
  type GameConfig,
} from '../../../src/data';
import { EventType } from '../../../src/sim/EventBus';
import { createRunState, PROJECTILE_SIDE } from '../../../src/sim/RunState';
import { Sim, SIM_STEP } from '../../../src/sim/Sim';
import { createSimContext, DamageQueue, damagePlayer, spawnEnemy } from '../../../src/sim/SimContext';
import { damageSystem } from '../../../src/sim/systems/DamageSystem';
import { projectileSystem, spawnProjectile } from '../../../src/sim/systems/ProjectileSystem';

const observe = deriveRunConfig('normal', { ai: 'observe' });

function drainHits(state: ReturnType<typeof createRunState>) {
  const hits: number[][] = [];
  state.events.drain((t, a, b, c, d) => {
    if (t === EventType.enemyHit) hits.push([a, b, c, d]);
  });
  return hits;
}

describe('DamageQueue', () => {
  it('stores source and family per entry, defaulting to NO_SOURCE and physical', () => {
    const q = new DamageQueue(4);
    q.push(3, 10, 7, FAMILY.frost);
    q.push(4, 5);
    expect([q.source[0], q.family[0]]).toEqual([7, FAMILY.frost]);
    expect([q.source[1], q.family[1]]).toEqual([NO_SOURCE, FAMILY.physical]);
  });
});

describe('DamageSystem with resistance', () => {
  function setup(viewBoost = 1) {
    const state = createRunState(1);
    const ctx = createSimContext(state);
    state.player.viewBoost = viewBoost;
    const id = spawnEnemy(state, 0, 0, 0);
    state.enemies.hp[id] = state.enemies.maxHp[id] = 1e6;
    return { state, ctx, id };
  }

  it('reduces only the resisted family, by 1 − min(resist, MAX_RESIST), before the view boost', () => {
    const { state, ctx, id } = setup(1.5);
    state.enemies.resist[id * FAMILY_COUNT + FAMILY.venom] = 0.25;
    state.enemies.resist[id * FAMILY_COUNT + FAMILY.frost] = 0.9; // above the cap: treated as 0.6
    ctx.damage.push(id, 100, 0, FAMILY.venom);
    ctx.damage.push(id, 100, 1, FAMILY.frost);
    ctx.damage.push(id, 100, 2, FAMILY.shock);
    damageSystem(ctx, SIM_STEP);
    const hits = drainHits(state);
    expect(hits[0][1]).toBeCloseTo(100 * (1 - 0.25) * 1.5, 5);
    expect(hits[1][1]).toBeCloseTo(100 * (1 - MAX_RESIST) * 1.5, 5);
    expect(hits[1][1]).toBeCloseTo(60, 5);
    expect(hits[2][1]).toBe(150);
    expect(state.enemies.hp[id]).toBeCloseTo(1e6 - 322.5, 3);
  });

  it('emits enemyHit(id, amount, family, source)', () => {
    const { state, ctx, id } = setup();
    ctx.damage.push(id, 12, 5, FAMILY.shock);
    damageSystem(ctx, SIM_STEP);
    expect(drainHits(state)).toEqual([[id, 12, FAMILY.shock, 5]]);
  });

  it('with no resistance the damage is exactly amount × viewBoost (Req 3.8)', () => {
    const { state, ctx, id } = setup(1.37);
    ctx.damage.push(id, 17.3, 0, FAMILY.flame);
    damageSystem(ctx, SIM_STEP);
    expect(drainHits(state)[0][1]).toBe(Math.fround(17.3) * 1.37);
  });
});

describe('spawnEnemy resistances', () => {
  it('copies base resistances from config and clears them when the slot is reused', () => {
    const enemies = GAME_CONFIG.enemies.map((e, i) => (i === 0 ? { ...e, resist: { venom: 0.3, shock: 0.6 } } : e));
    const config: GameConfig = { ...GAME_CONFIG, enemies };
    const state = createRunState(1, config);
    const a = spawnEnemy(state, 0, 0, 0);
    const row = (id: number) => Array.from(state.enemies.resist.subarray(id * FAMILY_COUNT, (id + 1) * FAMILY_COUNT));
    expect(row(a)).toEqual([0, Math.fround(0.3), 0, 0, Math.fround(0.6)]);
    state.enemies.free(a);
    const b = spawnEnemy(state, 1, 0, 0);
    expect(b).toBe(a);
    expect(row(b)).toEqual([0, 0, 0, 0, 0]);
    expect(state.enemies.variant[b]).toBe(0);
  });

  it('records the spawn time', () => {
    const state = createRunState(1);
    state.clock.elapsed = 42.5;
    const id = spawnEnemy(state, 0, 0, 0);
    expect(state.enemies.spawnedAt[id]).toBe(42.5);
  });
});

describe('PressureAccumulator', () => {
  it('records per (type, variant) only when enabled, and ignores out-of-range slots', () => {
    const p = new PressureAccumulator(3);
    p.recordSpawn(1, 0);
    expect(p.spawns[p.slot(1, 0)]).toBe(0);
    p.reset(true);
    p.recordSpawn(1, 2);
    p.recordDamageTaken(1, 2, FAMILY.flame, 7);
    p.recordDeath(1, 2, 3.5);
    p.recordDamageToPlayer(2, 0, 4);
    p.recordDamageToPlayer(-1, 0, 6);
    p.recordSpawn(3, 0);
    p.recordSpawn(0, MAX_VARIANTS);
    const s = p.slot(1, 2);
    expect([p.spawns[s], p.deaths[s], p.lifetime[s]]).toEqual([1, 1, 3.5]);
    expect(p.damageFrom(1, 2, FAMILY.flame)).toBe(7);
    expect(p.damageToPlayer[p.slot(2, 0)]).toBe(4);
    expect(p.otherDamageToPlayer).toBe(6);
    expect(p.spawns.reduce((a, b) => a + b, 0)).toBe(1);
    p.reset(false);
    expect(p.damageFrom(1, 2, FAMILY.flame)).toBe(0);
    expect(p.otherDamageToPlayer).toBe(0);
  });

  it('is off in disabled runs and on in observe runs', () => {
    expect(createRunState(1).ai.pressure.enabled).toBe(false);
    expect(createRunState(1, GAME_CONFIG, {}, observe).ai.pressure.enabled).toBe(true);
  });
});

describe('damage to the player is attributed to the enemy that dealt it', () => {
  it('contact, witch projectiles and unattributed damage', () => {
    const state = createRunState(3, GAME_CONFIG, {}, observe);
    const ctx = createSimContext(state);
    const pressure = state.ai.pressure;
    // Direct call with a source.
    expect(damagePlayer(state, 5, 2, 1)).toBe(true);
    expect(pressure.damageToPlayer[pressure.slot(2, 1)]).toBe(5);
    // Enemy projectile: the shooter's type and variant travel with it.
    state.player.invuln = 0;
    const witchType = GAME_CONFIG.enemies.findIndex((e) => e.behaviour === 'witch');
    const shot = spawnProjectile(ctx, PROJECTILE_SIDE.ENEMY, witchType, state.player.x, state.player.y, 0, 0, 6, 9, 0, 2);
    state.projectiles.variant[shot] = 3;
    projectileSystem(ctx, SIM_STEP);
    expect(pressure.damageToPlayer[pressure.slot(witchType, 3)]).toBe(9);
    // No source.
    state.player.invuln = 0;
    damagePlayer(state, 4);
    expect(pressure.otherDamageToPlayer).toBe(4);
  });
});

describe('every hit in a real run carries a consistent family and source', () => {
  it('all parts at level 5 and every mutation, 40 s, observe mode', () => {
    const sim = new Sim({ seed: 77, runConfig: observe });
    const state = sim.state;
    for (const p of BODY_PARTS) state.build.parts.set(p.id, { level: 5, merged: false, rareBonuses: 0 });
    for (const m of MUTATIONS) state.build.mutations.add(m.id);
    const table = abilityTable(state.config);
    const seen = new Set<number>();
    let hitTotal = 0;
    let hurtTotal = 0;
    let rng = 12345;
    const rand = () => ((rng = (rng * 1103515245 + 12345) >>> 0) / 2 ** 32);
    for (let step = 0; step < 40 / SIM_STEP && state.outcome === null; step++) {
      state.player.hp = state.player.maxHp; // stay alive
      // Walk in a slow circle (dash-based abilities need movement) inside a crowd of tough enemies.
      sim.setInput(Math.cos(step / 90), Math.sin(step / 90));
      if (step % 10 === 0 && state.enemies.count < 40) {
        const a = rand() * Math.PI * 2;
        const r = 60 + rand() * 220;
        const id = spawnEnemy(state, 0, state.player.x + Math.cos(a) * r, state.player.y + Math.sin(a) * r);
        if (id >= 0) state.enemies.hp[id] = state.enemies.maxHp[id] = 400;
      }
      sim.stepOnce(SIM_STEP);
      state.events.drain((t, _a, b, c, d) => {
        if (t === EventType.enemyHit) {
          expect(d, 'player damage always has an ability source').not.toBe(NO_SOURCE);
          expect(c, `family of source ${d}`).toBe(table.familyOf(d));
          seen.add(d);
          hitTotal += b;
        } else if (t === EventType.playerHurt) {
          hurtTotal += _a;
        }
      });
    }
    const seenIds = [...seen].map((s) => table.entries[s].id).sort();
    expect(seenIds).toEqual(table.entries.map((e) => e.id).sort());

    // Pressure accounts for all of it (Req 12.1).
    const p = state.ai.pressure;
    const sum = (a: ArrayLike<number>) => Array.from(a).reduce((x, y) => x + y, 0);
    expect(sum(p.deaths)).toBe(state.stats.kills);
    expect(sum(p.damageTaken)).toBeCloseTo(state.stats.damageDealt, 0);
    expect(sum(p.damageTaken) / hitTotal).toBeCloseTo(1, 9);
    expect(sum(p.damageToPlayer) + p.otherDamageToPlayer).toBeCloseTo(hurtTotal, 6);
    expect(sum(p.spawns)).toBeGreaterThanOrEqual(state.stats.kills);
    expect(sum(p.lifetime)).toBeGreaterThan(0);
  });
});
