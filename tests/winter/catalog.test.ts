import { expect, it } from 'vitest';
import { GAME_CONFIG } from '../../src/data';
import { prepareWinter, winterCatalog, type WinterCatalog } from '../../src/winter/data/catalog';
import { WinterSession, type WinterState } from '../../src/winter/WinterSession';

const prepare = (catalog = winterCatalog()) => prepareWinter(catalog, 'normal', id => id === 'player_body');

it('isolates both manifests from Classic and from subsequent edits', () => {
  const before = structuredClone(GAME_CONFIG);
  const minimal = winterCatalog();
  const complete = winterCatalog('complete');
  const a = prepare(minimal);
  const b = prepare(complete);
  expect([a.data.parts.length, a.data.recipes.length, a.data.events.length]).toEqual([4, 2, 3]);
  expect([b.data.parts.length, b.data.recipes.length, b.data.events.length]).toEqual([8, 5, 12]);
  expect(a.hash).not.toBe(b.hash);
  expect(a.hash).toBe(prepare(structuredClone(minimal)).hash);
  minimal.starter.damage++;
  expect(a.hash).not.toBe(prepare(minimal).hash);
  expect(a.data.starter.damage).toBe(12);
  expect(Object.isFrozen(a.data.recipes[0].requires[0])).toBe(true);
  expect(GAME_CONFIG).toEqual(before);
});

it('only hashes enabled rows, regardless of object insertion order', () => {
  const data = winterCatalog('complete');
  const hash = prepare(data).hash;
  data.events.pop();
  expect(prepare(data).hash).not.toBe(hash);
  const reordered = { ...data, starter: { pickupRadius: 170, count: 3, damage: 12, intervalTicks: 27 } };
  expect(prepare(reordered).hash).toBe(prepare(data).hash);
});

const errors: Record<string, (data: WinterCatalog) => void> = {
  duplicate: d => d.parts.push(d.parts[0]),
  disabledPartner: d => d.parts.pop(),
  wrongPartner: d => { d.recipes[0].requires[1].part = 'aurora_eye'; },
  missingRecipe: d => d.recipes.pop(),
  invalidLevel: d => { d.parts[0].levels[4] = 6; },
  missingLevel: d => d.parts[0].levels.pop(),
  unknownEvent: d => d.events.push('unavailable'),
  missingOpening: d => d.opening.pop(),
  duplicateOpening: d => { d.opening[0] = d.opening[1]; },
  nonfinite: d => { d.starter.damage = NaN; },
  overflow: d => { d.caps.orbs = 301; },
  insufficient: d => { d.caps.regular = 4; },
  invalidDuration: d => { d.duration = 540; },
  missingTexture: d => d.assets.push('missing'),
  emptyAssets: d => d.assets.pop(),
};
it.each(Object.keys(errors))('refuses %s before starting', key => {
  const data = winterCatalog();
  errors[key](data);
  expect(() => prepare(data)).toThrow(/Winter catalog/);
});

it('does not silently turn ranked or unknown starts into normal runs', () => {
  expect(() => prepareWinter(winterCatalog(), 'daily-ranked', () => true)).toThrow(/submode/);
});

it('ignores late completions, including errors, after exit and re-entry', async () => {
  const states: WinterState[] = [];
  const pending: ((rules: ReturnType<typeof prepare>) => void)[] = [];
  let seed = 0;
  const session = new WinterSession(() => new Promise(resolve => pending.push(resolve)),
    () => ++seed, s => states.push(s));
  const old = session.start();
  await session.start();
  expect(pending).toHaveLength(1);
  session.close();
  const next = session.start();
  pending[1](prepare());
  await next;
  pending[0](prepare());
  await old;
  expect(states.map(s => s.phase)).toEqual(['loading', 'loading', 'ready']);
  expect(seed).toBe(1);
});

it('permits recovery and a fresh seed on each successful retry', async () => {
  const states: WinterState[] = [];
  let available = false, seed = 0;
  const session = new WinterSession(async () => prepareWinter(winterCatalog(), 'normal', () => available),
    () => ++seed, s => states.push(s));
  await session.start();
  available = true;
  await session.start();
  await session.start();
  expect(states.map(s => s.phase === 'ready' ? s.seed : s.phase))
    .toEqual(['loading', 'error', 'loading', 1, 'loading', 2]);
});
