// Feature: living-ecosystem-engine, task 6.1: damage families and the ability table (Req 3.1, 3.2, 3.7)
import { describe, expect, it } from 'vitest';
import {
  abilityTable,
  buildAbilityTable,
  BODY_PARTS,
  DAMAGE_FAMILIES,
  FAMILY,
  FAMILY_COLOURS,
  FAMILY_COUNT,
  familyName,
  GAME_CONFIG,
  isDamageFamily,
  MAX_ABILITIES,
  MAX_RESIST,
  MUTATIONS,
  NO_SOURCE,
  validateConfig,
  type BodyPartDef,
  type GameConfig,
  type MutationRecipe,
} from '../../../src/data';

describe('damage families', () => {
  it('keep their identifiers and numeric codes (a contract shared with telemetry and Snowmageddon)', () => {
    expect(DAMAGE_FAMILIES).toEqual(['physical', 'venom', 'flame', 'frost', 'shock']);
    expect(FAMILY_COUNT).toBe(5);
    DAMAGE_FAMILIES.forEach((f, i) => {
      expect(FAMILY[f]).toBe(i);
      expect(familyName(i)).toBe(f);
    });
    expect(familyName(5)).toBeUndefined();
  });

  it('cap resistance below 1 and give every family a colour', () => {
    expect(MAX_RESIST).toBe(0.6);
    expect(Object.keys(FAMILY_COLOURS).sort()).toEqual([...DAMAGE_FAMILIES].sort());
    expect(new Set(Object.values(FAMILY_COLOURS)).size).toBe(5);
  });

  it('isDamageFamily accepts only the known ids', () => {
    for (const f of DAMAGE_FAMILIES) expect(isDamageFamily(f)).toBe(true);
    for (const v of ['Physical', 'fire', '', undefined, 0]) expect(isDamageFamily(v)).toBe(false);
  });

  it('every shipped part and mutation has the family from the design table', () => {
    const byId = Object.fromEntries([...BODY_PARTS, ...MUTATIONS].map((d) => [d.id, d.family]));
    expect(byId).toEqual({
      blob_spit: 'venom',
      extra_eye: 'shock',
      fangs: 'physical',
      tentacle: 'physical',
      bat_wings: 'physical',
      ribcage: 'physical',
      swamp_gut: 'venom',
      ember_lung: 'flame',
      rime_gland: 'frost',
      beholder_gaze: 'shock',
      werewolf_frenzy: 'physical',
      bone_storm: 'physical',
      bog_kraken: 'venom',
      hellmaw: 'flame',
      glacier_ribs: 'frost',
    });
  });

  it('every family is reachable in a normal run, and the validator says when one is not (Req 3.3)', () => {
    expect(validateConfig(GAME_CONFIG, { v2: true })).toEqual([]);
    const noFrost: GameConfig = {
      ...GAME_CONFIG,
      bodyParts: BODY_PARTS.filter((p) => p.family !== 'frost'),
      mutations: MUTATIONS.filter((m) => m.family !== 'frost'),
    };
    expect(validateConfig(noFrost, { v2: true })).toContain("no body part or mutation deals damage family 'frost'");
  });
});

describe('ability table', () => {
  const table = abilityTable(GAME_CONFIG);

  it('keeps part sources at their config index and puts mutations after the parts', () => {
    expect(table.partCount).toBe(BODY_PARTS.length);
    BODY_PARTS.forEach((p, i) => {
      expect(table.partSource(i)).toBe(i);
      expect(table.byId(p.id)).toMatchObject({ index: i, kind: 'part', family: p.family, familyCode: FAMILY[p.family] });
    });
    MUTATIONS.forEach((m, i) => {
      expect(table.mutationSource(i)).toBe(BODY_PARTS.length + i);
      expect(table.byId(m.id)).toMatchObject({ index: BODY_PARTS.length + i, kind: 'mutation', family: m.family });
    });
  });

  it('gives every ability a unique source that is never the reserved NO_SOURCE', () => {
    const sources = table.entries.map((e) => e.index);
    expect(new Set(sources).size).toBe(sources.length);
    expect(sources).not.toContain(NO_SOURCE);
    expect(sources).toEqual(sources.map((_, i) => i));
  });

  it('maps sources to family codes, and unknown sources to physical', () => {
    for (const e of table.entries) expect(table.familyOf(e.index)).toBe(FAMILY[e.family]);
    expect(table.familyOf(NO_SOURCE)).toBe(FAMILY.physical);
    expect(table.partSource(-1)).toBe(NO_SOURCE);
    expect(table.partSource(BODY_PARTS.length)).toBe(NO_SOURCE);
    expect(table.mutationSource(MUTATIONS.length)).toBe(NO_SOURCE);
    expect(table.byId('nope')).toBeUndefined();
  });

  it('is built once per config', () => {
    expect(abilityTable(GAME_CONFIG)).toBe(table);
  });

  it('refuses more abilities than fit a source byte', () => {
    const parts = Array.from({ length: MAX_ABILITIES + 1 }, (_, i) => ({ ...BODY_PARTS[0], id: `p${i}` }));
    expect(() => buildAbilityTable(parts, [])).toThrow(/at most 255/);
    expect(() => buildAbilityTable(parts.slice(0, MAX_ABILITIES), [])).not.toThrow();
  });
});

describe('validateConfig: families and resistances', () => {
  const cfg = (patch: Partial<GameConfig>): GameConfig => ({ ...GAME_CONFIG, ...patch });
  const withPart = (patch: Partial<BodyPartDef> | Record<string, unknown>) =>
    cfg({ bodyParts: [{ ...BODY_PARTS[1], ...patch } as BodyPartDef, ...BODY_PARTS.slice(2), BODY_PARTS[0]] });
  const withMutation = (patch: Partial<MutationRecipe> | Record<string, unknown>) =>
    cfg({ mutations: [{ ...MUTATIONS[0], ...patch } as MutationRecipe, ...MUTATIONS.slice(1)] });
  const withResist = (resist: Record<string, unknown>) =>
    cfg({ enemies: [{ ...GAME_CONFIG.enemies[0], resist: resist as never }, ...GAME_CONFIG.enemies.slice(1)] });

  it('accepts the shipped config', () => {
    expect(validateConfig(GAME_CONFIG, { v2: true })).toEqual([]);
  });

  it('rejects unknown or missing families on parts and mutations', () => {
    expect(validateConfig(withPart({ family: 'fire' }))).toContain(
      "part 'extra_eye' has unknown damage family 'fire' (known: physical, venom, flame, frost, shock)",
    );
    expect(validateConfig(withPart({ family: undefined }))).toContain("part 'extra_eye' has no damage family");
    expect(validateConfig(withMutation({ family: 'Shock' }))).toContain(
      "mutation 'beholder_gaze' has unknown damage family 'Shock' (known: physical, venom, flame, frost, shock)",
    );
    expect(validateConfig(withMutation({ family: undefined }))).toContain("mutation 'beholder_gaze' has no damage family");
  });

  it('rejects a mutation id that is also a part id (one ability table)', () => {
    expect(validateConfig(withMutation({ id: 'fangs' }))).toContain("mutation id 'fangs' is also a body part id");
  });

  it('checks base enemy resistances: known family, within [0, MAX_RESIST]', () => {
    const id = GAME_CONFIG.enemies[0].id;
    expect(validateConfig(withResist({ venom: 0.6, frost: 0 }))).toEqual([]);
    expect(validateConfig(withResist({ fire: 0.2 }))).toContain(
      `enemy '${id}' resists unknown damage family 'fire' (known: physical, venom, flame, frost, shock)`,
    );
    for (const bad of [0.61, -0.1, Number.NaN, '0.2']) {
      expect(validateConfig(withResist({ flame: bad })), String(bad)).toContain(
        `enemy '${id}' flame resistance ${String(bad)} must be within [0, 0.6]`,
      );
    }
  });

  it('no shipped enemy has a base resistance (Req 3.8: damage unchanged until evolution)', () => {
    expect(GAME_CONFIG.enemies.filter((e) => e.resist && Object.keys(e.resist).length > 0)).toEqual([]);
  });
});
