// Feature: living-ecosystem-engine, task 6.4: Rime Gland, chill and Glacier Ribs (Req 3.2, 3.3)
import { describe, expect, it } from 'vitest';
import { BODY_PARTS, FAMILY, MUTATIONS, NON_DAMAGE_FIELDS } from '../../../src/data';
import {
  GLACIER_CHILL_SEC,
  GLACIER_CHILL_SLOW,
  GLACIER_DROP_INTERVAL,
  GLACIER_MAX_SHARDS,
  GLACIER_SHARD_DAMAGE,
  GLACIER_SHARD_SEC,
  glacierDroppedCount,
  glacierShards,
} from '../../../src/sim/abilities/glacierRibs';
import { getAbility } from '../../../src/sim/abilities/registry';
import { rimeGland, rimeGlandNova } from '../../../src/sim/abilities/rimeGland';
import { createRunState, type RunState } from '../../../src/sim/RunState';
import { createSimContext, spawnEnemy, type SimContext } from '../../../src/sim/SimContext';
import { abilitySystem } from '../../../src/sim/systems/AbilitySystem';
import { enemyAISystem } from '../../../src/sim/systems/EnemyAISystem';
import { getMutationAbility, mutationAbilitySystem } from '../../../src/sim/systems/MutationAbilitySystem';
import { eligibleMutations } from '../../../src/sim/upgrades/MutationSystem';

const DT = 1 / 60;
const rime = BODY_PARTS.find((p) => p.id === 'rime_gland')!;
const glacier = MUTATIONS.find((m) => m.id === 'glacier_ribs')!;

function setup(): { state: RunState; ctx: SimContext } {
  const state = createRunState(1);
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

describe('Rime Gland and Glacier Ribs data', () => {
  it('Rime Gland is a frost aoe part with five levels that each change a non-damage field', () => {
    expect(rime).toMatchObject({ family: 'frost', ability: 'aoe', maxLevel: 5, icon: 'icon_rime_gland', sprite: 'part_rime_gland' });
    expect(rime.starter).toBeUndefined();
    for (let i = 1; i < 5; i++) {
      expect(NON_DAMAGE_FIELDS.some((f) => rime.levels[i][f] !== rime.levels[i - 1][f]), `level ${i + 1}`).toBe(true);
    }
    expect(getAbility('rime_gland')).toBe(rimeGland);
  });

  it('Glacier Ribs needs Rime Gland 3 and Ribcage 2, is frost, and has a runtime', () => {
    expect(glacier).toMatchObject({ family: 'frost', abilityId: 'glacier_ribs', consumes: ['ribcage'], spriteKey: 'mutation_glacier_ribs' });
    expect(glacier.requires).toEqual([
      { partId: 'rime_gland', minLevel: 3 },
      { partId: 'ribcage', minLevel: 2 },
    ]);
    expect(getMutationAbility('glacier_ribs')).toBeDefined();
  });
});

describe('Rime Gland nova', () => {
  it('damages and chills everything within the radius, as frost from Rime Gland', () => {
    const { state, ctx } = setup();
    own(state, 'rime_gland', 1);
    const near = tough(state, 60, 0);
    const edge = tough(state, 0, rime.levels[0].radius! + 5); // body overlaps the edge
    const far = tough(state, 400, 0);
    rebuildHash(ctx);
    abilitySystem(ctx, DT);
    const src = ctx.abilities.sourceOf('rime_gland');
    const hit = new Set(Array.from({ length: ctx.damage.count }, (_, i) => ctx.damage.enemy[i]));
    expect(hit).toEqual(new Set([near, edge]));
    for (let i = 0; i < ctx.damage.count; i++) {
      expect([ctx.damage.amount[i], ctx.damage.source[i], ctx.damage.family[i]]).toEqual([rime.levels[0].damage, src, FAMILY.frost]);
    }
    const e = state.enemies;
    expect(e.slowAmt[near]).toBeCloseTo(rime.levels[0].slow!, 6);
    expect(e.slowTimer[near]).toBeCloseTo(rime.levels[0].duration!, 6);
    expect(e.slowAmt[far]).toBe(0);
    const nova = rimeGlandNova(ctx, state.config.bodyParts.indexOf(rime));
    expect(nova).toMatchObject({ active: true, radius: rime.levels[0].radius });
  });

  it('keeps the stronger slow and longer time, and the chill wears off in EnemyAISystem', () => {
    const { state, ctx } = setup();
    own(state, 'rime_gland', 1);
    const id = tough(state, 50, 0);
    state.enemies.slowAmt[id] = 0.6;
    state.enemies.slowTimer[id] = 0.2;
    rebuildHash(ctx);
    abilitySystem(ctx, DT);
    expect(state.enemies.slowAmt[id]).toBeCloseTo(0.6, 6); // stronger existing slow stays
    expect(state.enemies.slowTimer[id]).toBeCloseTo(rime.levels[0].duration!, 6); // longer time wins
    for (let i = 0; i < Math.ceil(rime.levels[0].duration! / DT) + 2; i++) enemyAISystem(ctx, DT);
    expect(state.enemies.slowAmt[id]).toBe(0);
  });
});

describe('Glacier Ribs', () => {
  function withRibs(glacierOwned: boolean) {
    const { state, ctx } = setup();
    own(state, 'ribcage', 2);
    own(state, 'rime_gland', 3);
    if (glacierOwned) state.build.mutations.add('glacier_ribs');
    return { state, ctx };
  }

  it('is offered once Rime Gland 3 and Ribcage 2 are owned', () => {
    const { state } = withRibs(false);
    expect(eligibleMutations(state).map((m) => m.id)).toContain('glacier_ribs');
    own(state, 'ribcage', 1);
    expect(eligibleMutations(state).map((m) => m.id)).not.toContain('glacier_ribs');
  });

  it('drops a shard at every bone each interval; shards expire and are capped', () => {
    const { ctx } = withRibs(true);
    rebuildHash(ctx);
    abilitySystem(ctx, DT); // ribcage ticks first, placing the bones
    mutationAbilitySystem(ctx, DT);
    const bones = BODY_PARTS.find((p) => p.id === 'ribcage')!.levels[1].count!;
    expect(glacierDroppedCount(ctx)).toBe(bones);
    const out: number[] = [];
    expect(glacierShards(ctx, out)).toBe(bones);
    // Long enough for many drops: never more than the cap, old shards expire.
    for (let i = 0; i < Math.round(10 / DT); i++) {
      abilitySystem(ctx, DT);
      mutationAbilitySystem(ctx, DT);
    }
    const live = glacierShards(ctx, out);
    expect(live).toBeLessThanOrEqual(GLACIER_MAX_SHARDS);
    expect(live).toBeLessThanOrEqual(Math.ceil(GLACIER_SHARD_SEC / GLACIER_DROP_INTERVAL) * bones);
    expect(glacierDroppedCount(ctx)).toBeGreaterThan(live);
  });

  it('shards hit and chill enemies on them, as frost from Glacier Ribs', () => {
    const { state, ctx } = withRibs(true);
    abilitySystem(ctx, DT);
    mutationAbilitySystem(ctx, DT);
    const out: number[] = [];
    glacierShards(ctx, out);
    const target = tough(state, out[0], out[1]);
    rebuildHash(ctx);
    ctx.damage.clear();
    const src = ctx.abilities.sourceOf('glacier_ribs');
    let shardHit = false;
    for (let i = 0; i < Math.round(0.6 / DT) && !shardHit; i++) {
      mutationAbilitySystem(ctx, DT);
      for (let q = 0; q < ctx.damage.count; q++) {
        if (ctx.damage.enemy[q] === target && ctx.damage.source[q] === src) {
          shardHit = true;
          expect(ctx.damage.family[q]).toBe(FAMILY.frost);
          expect(ctx.damage.amount[q]).toBeCloseTo(GLACIER_SHARD_DAMAGE, 6);
        }
      }
      ctx.damage.clear();
    }
    expect(shardHit).toBe(true);
    expect(state.enemies.slowAmt[target]).toBeCloseTo(GLACIER_CHILL_SLOW, 6);
    expect(state.enemies.slowTimer[target]).toBeCloseTo(GLACIER_CHILL_SEC, 6);
  });

  it('drops nothing without Ribcage', () => {
    const { state, ctx } = withRibs(true);
    state.build.parts.delete('ribcage');
    mutationAbilitySystem(ctx, DT);
    expect(glacierDroppedCount(ctx)).toBe(0);
  });
});
