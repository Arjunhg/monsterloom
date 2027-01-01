// Feature: living-ecosystem-engine, task 6.5: family presentation hooks (Req 3.6)
import { describe, expect, it } from 'vitest';
import { BODY_PARTS, FAMILY, FAMILY_COUNT, MAX_RESIST } from '../../../src/data';
import { describeLevelUp, familyLabel } from '../../../src/game/describe';
import { applyDevResist, parseDevResist } from '../../../src/game/devLoadout';
import { SFX } from '../../../src/game/keys';
import { EventType } from '../../../src/sim/EventBus';
import { createRunState } from '../../../src/sim/RunState';
import { createSimContext, spawnEnemy } from '../../../src/sim/SimContext';
import { abilitySystem } from '../../../src/sim/systems/AbilitySystem';
import { damageSystem } from '../../../src/sim/systems/DamageSystem';

const part = (id: string) => BODY_PARTS.find((p) => p.id === id)!;

describe('upgrade card text', () => {
  it('names the burn and the chill instead of a generic duration', () => {
    // Only duration and slow change, so they aren't cut by the 3-change limit.
    const only = (id: string) => ({
      ...part(id),
      levels: [
        { damage: 5, duration: 2, slow: 0.3 },
        { damage: 5, duration: 2.5, slow: 0.35 },
      ],
    });
    expect(describeLevelUp(only('ember_lung'), 1, 2)).toBe('+5% slow, +0.5 s burn');
    expect(describeLevelUp(only('rime_gland'), 1, 2)).toBe('+5% slow, +0.5 s chill');
    expect(describeLevelUp(only('swamp_gut'), 1, 2)).toBe('+5% slow, +0.5 s duration');
  });

  it('labels families for the card tag', () => {
    expect(familyLabel('flame')).toBe('FLAME');
    expect(familyLabel('physical')).toBe('PHYSICAL');
  });
});

describe('hit family and ability events for the renderer and sound', () => {
  it('DamageSystem remembers the family of the last hit', () => {
    const state = createRunState(1);
    const ctx = createSimContext(state);
    const id = spawnEnemy(state, 0, 0, 0);
    state.enemies.hp[id] = 1e6;
    ctx.damage.push(id, 1, 0, FAMILY.frost);
    damageSystem(ctx, 1 / 60);
    expect(state.enemies.hitFamily[id]).toBe(FAMILY.frost);
    state.enemies.free(id);
    expect(state.enemies.hitFamily[spawnEnemy(state, 0, 0, 0)]).toBe(0);
  });

  it('Ember Lung and Rime Gland emit abilityFired(source, family) when they fire', () => {
    const state = createRunState(1);
    const ctx = createSimContext(state);
    state.build.parts.set('ember_lung', { level: 1, merged: false, rareBonuses: 0 });
    state.build.parts.set('rime_gland', { level: 1, merged: false, rareBonuses: 0 });
    abilitySystem(ctx, 1 / 60);
    const fired: number[][] = [];
    state.events.drain((t, a, b) => {
      if (t === EventType.abilityFired) fired.push([a, b]);
    });
    expect(fired).toEqual(
      expect.arrayContaining([
        [ctx.abilities.sourceOf('ember_lung'), FAMILY.flame],
        [ctx.abilities.sourceOf('rime_gland'), FAMILY.frost],
      ]),
    );
    expect(SFX.flame).toBe('sfx_flame');
    expect(SFX.frost).toBe('sfx_frost');
  });
});

describe('?resist= dev flag', () => {
  it('parses families and caps values', () => {
    const r = parseDevResist('venom:0.4, frost:2, nope:0.3, shock:0')!;
    expect(Array.from(r)).toEqual([0, Math.fround(0.4), 0, Math.fround(MAX_RESIST), 0]);
    expect(parseDevResist('')).toBeNull();
    expect(parseDevResist('shock:0')).toBeNull();
  });

  it('writes the resistances onto every alive enemy', () => {
    const state = createRunState(1);
    const a = spawnEnemy(state, 0, 0, 0);
    const b = spawnEnemy(state, 1, 0, 0);
    applyDevResist(state, parseDevResist('flame:0.5')!);
    for (const id of [a, b]) expect(state.enemies.resist[id * FAMILY_COUNT + FAMILY.flame]).toBeCloseTo(0.5, 6);
  });
});
