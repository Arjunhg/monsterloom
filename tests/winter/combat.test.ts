import { expect, it } from 'vitest';
import fc from 'fast-check';
import { fire, families } from '../../src/winter/core/Combat';
import { checkOffers, nextCost } from '../../src/winter/core/Offers';
import { firstDivergence, WinterRun } from '../../src/winter/core/WinterRun';
import { winterCatalog, prepareWinter } from '../../src/winter/data/catalog';

const rules = prepareWinter(winterCatalog(), 'normal', () => true);
const start = () => new WinterRun(rules, 42);
const until = (run: WinterRun, tick: number) => {
  while (run.tick < tick && run.step()) { /* stop on offers or death */ }
};
function empty(run: WinterRun) {
  const pool = run['entities'];
  for (const e of pool.ordered()) pool.release(e.ref);
  return pool;
}

it('starts east by serial, fires a 20 degree fan every 27 ticks and one-shots a 10 HP imp', () => {
  const run = start();
  const shots = run['entities'].ordered().filter(e => e.shot);
  expect(shots.map(e => Math.round(Math.atan2(e.shot!.vy, e.shot!.vx) * 180 / Math.PI))).toEqual([-10, 0, 10]);
  expect(families).toEqual(['physical', 'venom', 'flame', 'frost', 'shock']);
  until(run, 43);
  const { reliable, impacts } = run.drainFacts();
  expect(reliable.filter(f => f.cause === 'shot').map(f => f.tick)).toEqual([0, 0, 0, 27, 27, 27]);
  expect(impacts).toHaveLength(1);
  expect(impacts[0]).toMatchObject({ ability: 'starter', magnitude: 12, family: 'physical', tick: 43 });
  expect(run.view().kills).toBe(1);
  expect(run['state'].credits[0].source).toEqual(impacts[0].source);
});

it.each([420, 420.001, Infinity])('checks inclusive range and last travel heading at %s', d => {
  const run = start(), pool = empty(run);
  run.move(0, -1);
  run.step();
  run.move(0, 0);
  if (isFinite(d)) pool.add({ kind: 'regular', id: 'snow_imp', x: d, y: run.view().y, expires: null });
  fire(run['state'], pool, rules.data.starter, () => {});
  const centre = pool.ordered().filter(e => e.shot)[1];
  expect(centre.shot!.vx).toBeCloseTo(d === 420 ? 6 : 0);
  expect(centre.shot!.vy).toBeCloseTo(d === 420 ? 0 : -6);
  until(run, 71);
  expect(pool.get(centre.ref)).toBeNull();
});

it('deduplicates simultaneous hits, reuses slots safely and merges overflow into a capped drop', () => {
  const data = winterCatalog();
  data.caps.orbs = 1;
  const run = new WinterRun(prepareWinter(data, 'normal', () => true), 42);
  const pool = run['entities'];
  for (const e of pool.ordered()) if (e.enemy) e.x = e.y = 0;
  run.step();
  expect(run.view().kills).toBe(1);
  expect(run.view().energy).toBe(1);
  expect(run.drainFacts().impacts).toHaveLength(1);
  const old = run['state'].credits[0].source;
  pool.add({ kind: 'orbs', id: 'energy', x: 200, y: 0, expires: null, orb: { value: 2, pulled: false } });
  until(run, 28);
  expect(run.view().kills).toBe(2);
  expect(pool.ordered().find(e => e.orb)?.orb?.value).toBe(3);
  expect(pool.get(old)).toBeNull();
  expect(new Set(run['state'].credits.map(c => c.serial)).size).toBe(2);
});

it('honours both grace intervals, stable contact order and death before an eligible offer', () => {
  const run = start(), pool = run['entities'];
  const [first, second] = pool.ordered();
  for (const e of [first, second]) {
    e.x = e.y = 0;
    e.enemy!.hp = 10000;
  }
  until(run, 89);
  expect(run.view().hp).toBe(100);
  until(run, 119);
  expect(run.view().hp).toBe(95);
  expect(run.drainFacts().reliable.find(f => f.cause === 'hurt')?.source).toEqual(first.ref);
  run.step();
  expect(run.view().hp).toBe(90);
  until(run, 479);
  run['state'].player.hp = 1;
  run['state'].energy = 6;
  run.step();
  expect(run.result?.outcome).toBe('defeat');
  expect(run.offer).toBeUndefined();
  expect(run.view().energy).toBe(6);
});

it.each(['glacier_maw', 'aurora_eye', 'blizzard_wings'])('reserves the partner for %s with two alternatives', part => {
  const run = start();
  until(run, 720);
  expect(run.tick).toBeGreaterThanOrEqual(480);
  const first = run.offer!;
  expect([...first.options].sort()).toEqual([...rules.data.opening].sort());
  const hash = run.hash();
  run.advance(6000);
  expect(run.hash()).toBe(hash);
  const choice = { kind: 'choose', offer: first.id, index: first.options.indexOf(part) } as const;
  expect(run.command(choice)).toBe(true);
  until(run, 1440);
  expect(run.tick).toBeGreaterThanOrEqual(1260);
  expect(run.command(choice)).toBe(false);
  const second = run.offer!;
  expect(new Set(second.options).size).toBe(3);
  const partner = part === 'glacier_maw' ? 'yeti_arms' : part === 'aurora_eye' ? 'blizzard_wings' : 'aurora_eye';
  expect(second.partner).toBe(partner);
  expect(second.options).toContain(partner);
  expect(run['state'].spent).toBe(14);
  expect(run['state'].gathered).toBe(run.view().energy + 14);
  expect(run.recording().commands.some(c => c.kind === 'offer')).toBe(false);
});

it('replays an automatic paused choice exactly once and releases guaranteed caches on a shortfall', () => {
  const run = start();
  run.move(-1, 0);
  until(run, 720);
  expect(run.tick).toBe(720);
  expect(run.offer).toBeDefined();
  run.command({ kind: 'choose', offer: run.offer!.id, index: 2 });
  run.move(-1, 0);
  until(run, 1440);
  expect(run.tick).toBe(1440);
  expect(run.offer?.id).toBe(2);
  expect(firstDivergence(rules, run.recording(), run.recording())).toBeNull();
}, 15000);

it('defers ordinary offers during locked lanes, respects cooldown and carries surplus', () => {
  const run = start(), s = run['state'];
  s.tick = 2399;
  s.opening.ordinaryOffers = true;
  s.opening.paid = 14;
  s.energy = 90;
  until(run, 2549);
  expect(run.offer).toBeUndefined();
  run.step();
  expect(run.view().energy).toBe(90 + s.gathered - 10);
  expect(run.command({ kind: 'choose', offer: run.offer!.id, index: 0 })).toBe(true);
  until(run, 2789);
  expect(run.offer).toBeUndefined();
  run.step();
  expect(run.offer?.id).toBe(2);
  expect(run['state'].spent).toBe(22);
  expect(nextCost(s)).toBe(14);
});

it('allows only owned upgrades at four sockets, including a one-card menu', () => {
  const run = new WinterRun(prepareWinter(winterCatalog('complete'), 'normal', () => true), 2);
  const s = run['state'];
  s.tick = 2000;
  s.opening.paid = 14;
  s.opening.ordinaryOffers = true;
  s.energy = 10;
  s.parts = { glacier_maw: 5, yeti_arms: 4, aurora_eye: 5, blizzard_wings: 5 };
  expect(run.queueOffer(['avalanche_core'])).toBe(false);
  run.step();
  expect(run.offer?.options).toEqual(['yeti_arms']);
});

// Feature: winter-jam-snowmageddon, Property 5: Conservation
it('conserves energy through capped builds, healing, point conversion and the 32 cost limit', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 5000 }), energy => {
    const run = start(), s = run['state'];
    s.tick = 2000;
    s.opening.ordinaryOffers = true;
    s.opening.paid = 14;
    s.player.hp = 91;
    s.energy = energy;
    s.parts = { glacier_maw: 5, yeti_arms: 5, aurora_eye: 5, blizzard_wings: 5 };
    const costs: number[] = [];
    checkOffers(s, rules.data, run['streams'], () => { throw new Error('No socket'); }, n => costs.push(n));
    expect(costs.every((n, i) => n === Math.min(32, 10 + 2 * i))).toBe(true);
    expect(s.spent + s.energy).toBe(energy);
    expect(s.energy).toBeLessThan(nextCost(s));
    expect(s.player.hp).toBe(energy >= 10 ? 100 : 91);
    expect(s.score).toBe(25 * Math.max(0, costs.length - 1));
  }), { numRuns: 100 });
});
it('banks early surplus through both gate boundaries without queueing a second menu', () => {
  const run = start();
  const s = run['state'];
  s.energy = 100;
  until(run, 479);
  expect(run.offer).toBeUndefined();
  run.step();
  expect(s.spent).toBe(6);
  expect(s.energy).toBe(100 + s.gathered - 6);
  run.command({ kind: 'choose', offer: 1, index: 1 });
  until(run, 1259);
  expect(run.offer).toBeUndefined();
  run.step();
  expect(s.spent).toBe(14);
  expect(s.energy).toBe(100 + s.gathered - 14);
  expect(s.offers).toHaveLength(1);
  expect(run.drainFacts().reliable.some(f => f.cause === 'snow-cache')).toBe(false);
});

it('keeps an offer frozen through blur and accepts the same selection only after resume', () => {
  const run = start();
  until(run, 720);
  const choice = { kind: 'choose', offer: 1, index: 0 } as const;
  const tick = run.tick;
  run.command({ kind: 'pause', reason: 'blur' });
  expect(run.command(choice)).toBe(false);
  expect(run.advance(5000)).toBe(0);
  run.command({ kind: 'resume', reason: 'blur' });
  expect(run.paused).toBe(true);
  expect(run.command(choice)).toBe(true);
  expect(run.tick).toBe(tick);
  expect(run.command(choice)).toBe(false);
});

it('pulls only reachable drops at eleven seconds and preserves energy after pickup', () => {
  const run = start();
  // Advance through the real offer gate without earning energy from earlier enemies.
  for (let i = 0; i < 659; i++) {
    empty(run);
    run.step();
  }
  const pool = empty(run);
  const origin = run.view().x;
  expect(run.view().energy).toBe(0);
  for (const x of [420, 421]) pool.add({ kind: 'orbs', id: 'energy', x: origin + x, y: 0, expires: null,
    orb: { value: 3, pulled: false } });
  run.step();
  expect(pool.ordered().map(e => e.x - origin)).toEqual([413, 421]);
  until(run, 719);
  expect(run.view().energy).toBe(3);
  run.step();
  expect(run['state'].gathered).toBe(6);
  expect(run['state'].spent).toBe(6);
  expect(run.view().energy).toBe(0);
});
