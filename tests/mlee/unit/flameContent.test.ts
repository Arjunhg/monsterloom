// Feature: living-ecosystem-engine, task 6.3: Ember Lung, burn and Hellmaw (Req 3.2, 3.3)
import { describe, expect, it } from 'vitest';
import { BODY_PARTS, FAMILY, GAME_CONFIG, MUTATIONS, NON_DAMAGE_FIELDS, validateConfig } from '../../../src/data';
import { EMBER_BURN_DPS_PER_DAMAGE, emberLung, emberLungCone, inCone } from '../../../src/sim/abilities/emberLung';
import { HELLMAW_BURN_DPS, HELLMAW_BURN_SEC, hellmawIgnitedCount } from '../../../src/sim/abilities/hellmaw';
import { createParams, effectiveParams } from '../../../src/sim/abilities/params';
import { getAbility } from '../../../src/sim/abilities/registry';
import { EventType } from '../../../src/sim/EventBus';
import { createRunState, PROJECTILE_SIDE, type RunState } from '../../../src/sim/RunState';
import { createSimContext, spawnEnemy, type SimContext } from '../../../src/sim/SimContext';
import { abilitySystem } from '../../../src/sim/systems/AbilitySystem';
import { applyBurn, BURN_TICK_SEC, burnSystem } from '../../../src/sim/systems/BurnSystem';
import { damageSystem } from '../../../src/sim/systems/DamageSystem';
import { getMutationAbility, mutationAbilitySystem } from '../../../src/sim/systems/MutationAbilitySystem';
import { projectileSystem } from '../../../src/sim/systems/ProjectileSystem';
import { eligibleMutations } from '../../../src/sim/upgrades/MutationSystem';

const DT = 1 / 60;
const ember = BODY_PARTS.find((p) => p.id === 'ember_lung')!;
const hellmawRecipe = MUTATIONS.find((m) => m.id === 'hellmaw')!;

function setup(seed = 1): { state: RunState; ctx: SimContext } {
  const state = createRunState(seed);
  const ctx = createSimContext(state);
  state.player.x = 0;
  state.player.y = 0;
  return { state, ctx };
}

function own(state: RunState, partId: string, level: number): void {
  state.build.parts.set(partId, { level, merged: false, rareBonuses: 0 });
}

function rebuildHash(ctx: SimContext): void {
  const e = ctx.state.enemies;
  ctx.enemyHash.clear();
  for (let k = 0; k < e.count; k++) {
    const id = e.pool.activeIds[k];
    ctx.enemyHash.insert(id, e.x[id], e.y[id]);
  }
}

function tough(state: RunState, x: number, y: number): number {
  const id = spawnEnemy(state, 0, x, y);
  state.enemies.hp[id] = state.enemies.maxHp[id] = 1e6;
  return id;
}

describe('Ember Lung data', () => {
  it('is a flame aoe part with five levels that each change a non-damage field', () => {
    expect(ember).toMatchObject({ family: 'flame', ability: 'aoe', maxLevel: 5, icon: 'icon_ember_lung', sprite: 'part_ember_lung' });
    expect(ember.starter).toBeUndefined();
    expect(ember.levels).toHaveLength(5);
    for (let i = 1; i < 5; i++) {
      expect(NON_DAMAGE_FIELDS.some((f) => ember.levels[i][f] !== ember.levels[i - 1][f]), `level ${i + 1}`).toBe(true);
    }
    expect(getAbility('ember_lung')).toBe(emberLung);
  });

  it('Hellmaw needs Ember Lung 3 and Fangs 2, is flame, and has a runtime', () => {
    expect(hellmawRecipe).toMatchObject({ family: 'flame', abilityId: 'hellmaw', consumes: ['fangs'], spriteKey: 'mutation_hellmaw' });
    expect(hellmawRecipe.requires).toEqual([
      { partId: 'ember_lung', minLevel: 3 },
      { partId: 'fangs', minLevel: 2 },
    ]);
    expect(getMutationAbility('hellmaw')).toBeDefined();
  });

  it('the shipped config still validates', () => {
    expect(validateConfig(GAME_CONFIG, { v2: true })).toEqual([]);
  });
});

describe('inCone', () => {
  const half = (30 * Math.PI) / 180;
  const c = Math.cos(half);
  it('accepts bodies inside the cone and at the apex, rejects behind, too far or too wide', () => {
    expect(inCone(100, 0, 10, 1, 0, 150, c, half)).toBe(true);
    expect(inCone(5, 0, 10, 1, 0, 150, c, half)).toBe(true); // overlapping the apex
    expect(inCone(-100, 0, 10, 1, 0, 150, c, half)).toBe(false);
    expect(inCone(170, 0, 10, 1, 0, 150, c, half)).toBe(false);
    expect(inCone(158, 0, 10, 1, 0, 150, c, half)).toBe(true); // body reaches the tip
    expect(inCone(100, 100, 10, 1, 0, 150, c, half)).toBe(false); // 45°, outside ±30°
  });
  it('widens the edge by the body radius', () => {
    const y = Math.tan(half + 0.08) * 100;
    expect(inCone(100, y, 1, 1, 0, 200, c, half)).toBe(false);
    expect(inCone(100, y, 20, 1, 0, 200, c, half)).toBe(true);
  });
});

describe('Ember Lung breath', () => {
  function breathe(level = 1) {
    const { state, ctx } = setup();
    own(state, 'ember_lung', level);
    const front = tough(state, 100, 0);
    const behind = tough(state, -100, 0);
    const far = tough(state, 600, 0);
    rebuildHash(ctx);
    abilitySystem(ctx, DT);
    return { state, ctx, front, behind, far };
  }

  it('hits and ignites what is in the cone, as flame from Ember Lung', () => {
    const { state, ctx, front, behind, far } = breathe(1);
    const src = ctx.abilities.sourceOf('ember_lung');
    const pushes = Array.from({ length: ctx.damage.count }, (_, i) => [ctx.damage.enemy[i], ctx.damage.amount[i], ctx.damage.source[i], ctx.damage.family[i]]);
    expect(pushes).toEqual([[front, ember.levels[0].damage, src, FAMILY.flame]]);
    const e = state.enemies;
    expect(e.burnTimer[front]).toBeCloseTo(ember.levels[0].duration!, 5);
    expect(e.burnDps[front]).toBeCloseTo(ember.levels[0].damage * EMBER_BURN_DPS_PER_DAMAGE, 5);
    expect(e.burnSource[front]).toBe(src);
    expect(e.burnTimer[behind]).toBe(0);
    expect(e.burnTimer[far]).toBe(0);
    const cone = emberLungCone(ctx, state.config.bodyParts.indexOf(ember));
    expect(cone).toMatchObject({ active: true, angle: 0, range: ember.levels[0].range });
    expect(cone.spread).toBeCloseTo((ember.levels[0].spread! * Math.PI) / 180, 6);
  });

  it('scales with the damage stat and fires again after the cooldown', () => {
    const { state, ctx } = setup();
    own(state, 'ember_lung', 5);
    state.player.stats.damage = 1.5;
    tough(state, 80, 0);
    rebuildHash(ctx);
    const params = effectiveParams(state, state.config.bodyParts.indexOf(ember), createParams())!;
    abilitySystem(ctx, DT);
    expect(ctx.damage.amount[0]).toBeCloseTo(ember.levels[4].damage * 1.5, 4);
    ctx.damage.clear();
    const steps = Math.ceil(params.cooldown! / DT) + 1;
    let fired = 0;
    for (let i = 0; i < steps; i++) {
      abilitySystem(ctx, DT);
      fired += ctx.damage.count;
      ctx.damage.clear();
    }
    expect(fired).toBe(1);
  });
});

describe('burn', () => {
  it('keeps one burn per enemy: the longer time, the stronger damage with its source', () => {
    const { state } = setup();
    const id = tough(state, 0, 0);
    const e = state.enemies;
    applyBurn(state, id, 4, 2, 7);
    applyBurn(state, id, 2, 3, 8); // longer but weaker: time extends, source stays
    expect([e.burnTimer[id], e.burnDps[id], e.burnSource[id]]).toEqual([3, 4, 7]);
    applyBurn(state, id, 6, 1, 9); // stronger but shorter: damage and source change, time stays
    expect([e.burnTimer[id], e.burnDps[id], e.burnSource[id]]).toEqual([3, 6, 9]);
    applyBurn(state, id, 0, 5, 1);
    applyBurn(state, id, 5, 0, 1);
    expect([e.burnTimer[id], e.burnDps[id]]).toEqual([3, 6]);
  });

  it('ticks dps × tick as flame damage from the burn source, then ends', () => {
    const { state, ctx } = setup();
    const id = tough(state, 0, 0);
    const src = ctx.abilities.sourceOf('ember_lung');
    applyBurn(state, id, 10, 2, src);
    let total = 0;
    const hits: number[][] = [];
    for (let i = 0; i < Math.round(3 / DT); i++) {
      burnSystem(ctx, DT);
      damageSystem(ctx, DT);
      state.events.drain((t, _a, b, c, d) => {
        if (t === EventType.enemyHit) {
          hits.push([c, d]);
          total += b;
        }
      });
    }
    expect(hits.length).toBeGreaterThanOrEqual(Math.floor(2 / BURN_TICK_SEC) - 1);
    expect(hits.length).toBeLessThanOrEqual(Math.floor(2 / BURN_TICK_SEC));
    expect(hits.every(([family, source]) => family === FAMILY.flame && source === src)).toBe(true);
    expect(total).toBeCloseTo(hits.length * 10 * BURN_TICK_SEC, 4);
    expect(state.enemies.burnTimer[id]).toBe(0);
    expect(state.enemies.burnDps[id]).toBe(0);
  });

  it('is cleared when the enemy slot is reused', () => {
    const { state } = setup();
    const id = tough(state, 0, 0);
    applyBurn(state, id, 5, 2, 1);
    state.enemies.free(id);
    const again = spawnEnemy(state, 0, 0, 0);
    expect(again).toBe(id);
    expect([state.enemies.burnTimer[again], state.enemies.burnDps[again]]).toEqual([0, 0]);
  });
});

describe('Hellmaw', () => {
  function withFangs(hellmaw: boolean) {
    const { state, ctx } = setup();
    own(state, 'fangs', 2);
    own(state, 'ember_lung', 3);
    if (hellmaw) state.build.mutations.add('hellmaw');
    const target = tough(state, 120, 0);
    rebuildHash(ctx);
    return { state, ctx, target };
  }

  it('is offered once Ember Lung 3 and Fangs 2 are owned', () => {
    const { state } = withFangs(false);
    expect(eligibleMutations(state).map((m) => m.id)).toContain('hellmaw');
    state.build.parts.set('ember_lung', { level: 2, merged: false, rareBonuses: 0 });
    expect(eligibleMutations(state).map((m) => m.id)).not.toContain('hellmaw');
  });

  it('gives fang darts a burn; a hit burns the target with Hellmaw as the source', () => {
    const { state, ctx, target } = withFangs(true);
    const fangsSrc = ctx.abilities.sourceOf('fangs');
    const hellSrc = ctx.abilities.sourceOf('hellmaw');
    abilitySystem(ctx, DT);
    mutationAbilitySystem(ctx, DT);
    const pr = state.projectiles;
    const darts = pr.pool.activeIds.slice(0, pr.count).filter((id) => pr.ability[id] === fangsSrc);
    expect(darts.length).toBeGreaterThan(0);
    for (const id of darts) {
      expect(pr.side[id]).toBe(PROJECTILE_SIDE.PLAYER);
      expect([pr.burnDps[id], pr.burnSec[id], pr.burnSource[id]]).toEqual([HELLMAW_BURN_DPS, HELLMAW_BURN_SEC, hellSrc]);
    }
    expect(hellmawIgnitedCount(ctx)).toBe(darts.length);
    // A second tick doesn't re-mark the same darts.
    mutationAbilitySystem(ctx, DT);
    expect(hellmawIgnitedCount(ctx)).toBe(darts.length);

    // Ember Lung (owned for the recipe) also breathed on the target; clear that so only the darts count.
    ctx.damage.clear();
    state.enemies.burnTimer[target] = state.enemies.burnDps[target] = 0;
    // Fly the darts into the target.
    let hitFamily = -1;
    for (let i = 0; i < 60 && state.enemies.burnTimer[target] === 0; i++) {
      rebuildHash(ctx);
      projectileSystem(ctx, DT);
      for (let q = 0; q < ctx.damage.count; q++) if (ctx.damage.enemy[q] === target) hitFamily = ctx.damage.family[q];
      ctx.damage.clear();
    }
    expect(hitFamily).toBe(FAMILY.physical); // the dart itself is Fangs' physical hit
    expect(state.enemies.burnTimer[target]).toBeCloseTo(HELLMAW_BURN_SEC, 5);
    expect(state.enemies.burnSource[target]).toBe(hellSrc);
  });

  it('without Hellmaw, fang darts carry no burn', () => {
    const { state, ctx } = withFangs(false);
    abilitySystem(ctx, DT);
    mutationAbilitySystem(ctx, DT);
    const pr = state.projectiles;
    expect(pr.count).toBeGreaterThan(0);
    for (let k = 0; k < pr.count; k++) expect(pr.burnDps[pr.pool.activeIds[k]]).toBe(0);
  });
});
