// Phase 1 describes content identity and prerequisites. Ability behaviour lives in later phases.
const parts = ['glacier_maw', 'yeti_arms', 'aurora_eye', 'blizzard_wings',
  'frost_tentacles', 'avalanche_core', 'icicle_spine', 'frozen_heart'];
const recipes = [
  ['abominable_beast', 'glacier_maw', 'yeti_arms', 1],
  ['northern_lights', 'aurora_eye', 'blizzard_wings', 1],
  ['snow_kraken', 'frost_tentacles', 'avalanche_core', 2],
  ['absolute_zero', 'frozen_heart', 'icicle_spine', 2],
  ['whiteout', 'blizzard_wings', 'avalanche_core', 2],
] as const;
const balls = ['avalanche', 'glacier', 'golden', 'explosive', 'toxic', 'mimic', 'living'];
const enemies = ['snow_imp', 'packed_shambler', 'burrower', 'lantern_skater', 'powder_puff', 'hail_caller'];
const bosses = ['rimejaw', 'bellback', 'frost_mother'];
const events = [
  'snowball_apocalypse', 'frozen_time', 'mutation_madness', 'tiny_terror', 'giant_mutation',
  'loot_blizzard', 'great_escape', 'mirror_monster', 'icequake', 'monster_stampede',
  'midnight_aurora', 'snow_is_alive',
];
const opening = ['glacier_maw', 'aurora_eye', 'blizzard_wings'];
const limits = {
  regular: 140, special: 8, boss: 1, projectiles: 600, orbs: 300,
  hostileBalls: 6, friendlyBalls: 8, groundEffects: 12, drifts: 2,
};

export function winterCatalog(scope: 'minimal' | 'complete' = 'minimal') {
  const full = scope === 'complete';
  return {
    version: 'snow-1',
    duration: 300,
    caps: { ...limits },
    starter: { damage: 12, intervalTicks: 27, count: 3, pickupRadius: 170 },
    opening: [...opening],
    // Only the preview shell ships in this phase. Later releases extend the critical atlas list.
    assets: ['player_body'],
    parts: parts.slice(0, full ? 8 : 4).map(id => ({ id, levels: [1, 2, 3, 4, 5] })),
    recipes: recipes.slice(0, full ? 5 : 2).map(([id, first, second, level]) => ({
      id: String(id), requires: [{ part: String(first), level: Number(level) }, { part: String(second), level: 1 }],
    })),
    balls: balls.slice(0, full ? 7 : 3),
    enemies: enemies.slice(0, full ? 6 : 3),
    bosses: [...bosses],
    events: events.slice(0, full ? 12 : 3),
  };
}

export type WinterCatalog = ReturnType<typeof winterCatalog>;
type Immutable<T> = T extends object ? { readonly [K in keyof T]: Immutable<T[K]> } : T;

function check(ok: boolean, reason: string): asserts ok {
  if (!ok) throw new Error('Winter catalog: ' + reason);
}

function ids(label: string, entries: string[], known: string[], minimum: number) {
  check(new Set(entries).size === entries.length, 'duplicate ' + label);
  check(entries.every(id => known.includes(id)), 'unknown ' + label);
  check(known.slice(0, minimum).every(id => entries.includes(id)), 'missing ' + label);
}

// Objects are key-sorted. Array order matters for seeded draws and socket placement.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, child]) => JSON.stringify(key) + ':' + canonical(child)).join(',') + '}';
  }
  if (typeof value === 'number') check(Number.isFinite(value), 'non-finite value');
  return JSON.stringify(value);
}

function freeze<T>(value: T): Immutable<T> {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value as Immutable<T>;
}

export function prepareWinter(input: WinterCatalog, mode: string, hasAsset: (id: string) => boolean) {
  check(mode === 'normal', 'unsupported submode');
  const data = structuredClone(input);
  check(data.version === 'snow-1' && data.duration === 300, 'unsupported rules');
  for (const [key, max] of Object.entries(limits)) {
    const n = data.caps[key as keyof typeof limits];
    check(Number.isInteger(n) && n > 0 && n <= max, 'invalid cap ' + key);
  }
  check(data.caps.regular >= 12 && data.caps.hostileBalls >= 2, 'opening capacity');
  const { damage, intervalTicks, count, pickupRadius } = data.starter;
  check([damage, intervalTicks, count, pickupRadius].every(n => Number.isSafeInteger(n) && n > 0)
    && count <= Math.min(6, data.caps.projectiles) && damage >= 10, 'starter');
  ids('opening', data.opening, opening, 3);
  ids('part', data.parts.map(p => p.id), parts, 4);
  ids('recipe', data.recipes.map(r => r.id), recipes.map(r => r[0]), 2);
  ids('ball', data.balls, balls, 3);
  ids('enemy', data.enemies, enemies, 3);
  ids('boss', data.bosses, bosses, 3);
  ids('event', data.events, events, 3);
  for (const part of data.parts) {
    check(part.levels.length === 5 && part.levels.every((n, i) => n === i + 1), 'levels ' + part.id);
  }
  for (const recipe of data.recipes) {
    const [, first, second, level] = recipes.find(r => r[0] === recipe.id)!;
    check(recipe.requires.length === 2 && recipe.requires.every(({ part, level: n }, i) =>
      part === (i ? second : first) && n === (i ? 1 : level) &&
      data.parts.some(p => p.id === part && p.levels.includes(n))), 'invalid partner for ' + recipe.id);
  }
  check(data.assets.includes('player_body') && new Set(data.assets).size === data.assets.length,
    'critical asset list');
  for (const id of data.assets) check(typeof id === 'string' && !!id && hasAsset(id), 'missing asset ' + id);
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(canonical({ mode, data }))) {
    hash = Math.imul(hash ^ byte, 0x01000193);
  }
  return freeze({ mode, data, hash: (hash >>> 0).toString(16).padStart(8, '0') });
}
