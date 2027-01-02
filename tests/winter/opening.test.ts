import { expect, it, vi } from 'vitest';
import { WinterSession, type WinterState } from '../../src/winter/WinterSession';
import { fillCache, openingState, type OpeningCue } from '../../src/winter/core/Opening';
import { WinterRun, VIEW } from '../../src/winter/core/WinterRun';
import { prepareWinter, winterCatalog } from '../../src/winter/data/catalog';

// Isolate the no-combat, no-pickup timeline oracle. combat.test exercises
// the same scheduler with live damage, progression and automatic pauses.
vi.mock('../../src/winter/core/Combat', () => ({ fire: vi.fn(), combat: vi.fn() }));
vi.mock('../../src/winter/core/Offers', async importActual => ({
  ...await importActual<typeof import('../../src/winter/core/Offers')>(), checkOffers: vi.fn(),
}));

const rules = prepareWinter(winterCatalog(), 'normal', () => true);
const start = () => new WinterRun(rules, 42);
function until(run: WinterRun, tick: number) {
  while (run.tick < tick) if (!run.step()) throw new Error('Blocked at ' + run.tick);
}
function facts(run: WinterRun, cause: string) {
  return run.drainFacts().reliable.filter(f => f.cause === cause);
}

// Independent tick oracle, including all four 90-tick feed slots.
const beats: [number, string, number?][] = [
  [0, 'snow_imp', 5], [180, 'snow_imp'], [270, 'packed_shambler'], [300, 'ridge'],
  [360, 'snow_imp'], [450, 'packed_shambler'], [480, 'offer-window'], [660, 'pull-drops'],
  [720, 'snow-cache'], [720, 'snow_imp', 6], [720, 'burrower'], [780, 'lane-lock'],
  [900, 'lane-entry'], [1080, 'ring-warning'], [1200, 'ring'], [1200, 'snow_imp', 12],
  [1260, 'offer-window'], [1440, 'snow-cache'], [1500, 'fusion-check'], [1680, 'elite-crest'],
  [1860, 'gold'], [1920, 'ordinary-offers'], [2220, 'drift-waddle'], [2280, 'drift-open'],
  [2400, 'lane-lock'], [2400, 'snow_imp', 8], [2520, 'lane-entry'], [2580, 'lane-lock'],
  [2700, 'lane-entry'], [3000, 'traffic'], [3120, 'boss-shadow'], [3360, 'crack'],
  [3600, 'rimejaw'], [3600, 'charge-tell'], [5100, 'boss-retreat'],
];

it('issues every no-pickup beat exactly once across frozen boundaries and preserves ordering', () => {
  const run = start();
  for (const tick of new Set(beats.map(b => b[0]))) {
    for (const t of tick ? [tick - 1, tick, tick + 1] : [0, 1]) {
      until(run, t);
      const batch = run.drainFacts().reliable.filter(f => f.tick === t);
      for (const [at, cause, count = 1] of beats) {
        if (at === tick) expect(batch.filter(f => f.cause === cause), cause + ' at ' + t)
          .toHaveLength(t === tick ? count : 0);
      }
      run.command({ kind: 'pause', reason: 'user' });
      const before = run.hash();
      expect(run.advance(5000)).toBe(0);
      expect(run.step()).toBe(false);
      expect(run.hash()).toBe(before);
      run.command({ kind: 'resume', reason: 'user' });
      expect(run.drainFacts().reliable.map(f => f.cause)).toEqual(['pause-user', 'resume-user']);
    }
  }
  expect(run.snapshot().state.energy).toBe(20);
});

it('stages fixed east-first targets and alternates offscreen relative to the moving camera', () => {
  const run = start();
  const imps = facts(run, 'snow_imp');
  imps.forEach(({ x, y }, i) => {
    expect(x).toBeCloseTo(280 * Math.cos(i * 2 * Math.PI / 5));
    expect(y).toBeCloseTo(280 * Math.sin(i * 2 * Math.PI / 5));
  });
  run.move(1, 0);
  until(run, 479);
  const feed = run.drainFacts().reliable.filter(f => f.target);
  expect(feed.map(f => f.tick)).toEqual([180, 270, 360, 450]);
  feed.forEach(f => expect(Math.abs(f.x - (f.tick - 1) * 220 / 60)).toBeCloseTo(VIEW.width / 2 + 48));
  expect(run.snapshot().entities.slots[0].entity).toMatchObject({ x: 280, y: 0 });
});

it('preserves the 100 degree travel gate even at minimum capacity and retains the last heading', () => {
  const data = winterCatalog();
  data.caps.regular = 12;
  const run = new WinterRun(prepareWinter(data, 'normal', () => true), 42);
  until(run, 1198);
  run.move(0, -1);
  run.step();
  run.move(0, 0);
  run.step();
  const { x, y } = run.view();
  const ring = run.snapshot().entities.slots.flatMap(s => s.entity?.kind === 'regular' ? s.entity : []);
  expect(ring).toHaveLength(12);
  const angles = ring.map(e => {
    expect(e.id).toBe('snow_imp');
    expect(Math.hypot(e.x - x, e.y - y)).toBeCloseTo(310);
    return (Math.atan2(e.y - y, e.x - x) * 180 / Math.PI + 450) % 360;
  }).sort((a, b) => a - b);
  angles.forEach((angle, i) => expect(angle).toBeCloseTo(50 + 260 * i / 11));
});

it('grants only the missing energy, before or after spending, without consuming overflow', () => {
  const run = { tick: 720, opening: openingState(), energy: 4, player: { x: 0, y: 0 } };
  const grants: OpeningCue[] = [];
  const emit = (cue: OpeningCue) => grants.push(cue);
  fillCache(run, 1, emit);
  fillCache(run, 1, emit);
  expect(run.energy).toBe(6);
  run.opening.paid = 6;
  run.energy = 3;
  fillCache(run, 2, emit);
  expect(run.energy).toBe(8);
  run.energy = 24;
  fillCache(run, 2, emit);
  expect(run.energy).toBe(24);
  expect(grants.map(g => g.magnitude)).toEqual([2, 5]);
});

it('locks a harmless teaching pass and two spaced lanes despite camera movement and a paused choice', () => {
  const run = start();
  until(run, 720);
  run.move(1, 0);
  until(run, 780);
  const first = facts(run, 'lane-lock')[0];
  expect(first.lane).toMatchObject({ entry: 900, harmless: true });
  expect(first.x).toBeCloseTo(59 * 220 / 60 + 60);
  expect(run.snapshot().entities.slots.filter(s => s.entity?.x === first.x)).toHaveLength(6);
  run.queueOffer(rules.data.opening);
  expect(run.advance(10000)).toBe(0);
  run.command({ kind: 'choose', offer: run.offer!.id, index: 1 });
  run.move(1, 0);
  until(run, 2400);
  const lanes = run.snapshot().state.opening.lanes;
  expect(lanes[1].x - lanes[0].x - (72 + 60 + 60)).toBeGreaterThanOrEqual(96);
  for (const lane of lanes) {
    expect(run.snapshot().entities.slots.filter(s => s.entity?.x === lane.x)).toHaveLength(4);
  }
  run.move(-1, 0);
  until(run, 2700);
  const all = [first, ...run.drainFacts().reliable];
  const locks = all.filter(f => f.cause === 'lane-lock');
  const entries = all.filter(f => f.cause === 'lane-entry');
  expect(entries.map(f => f.lane)).toEqual([first.lane, ...lanes]);
  expect(entries.map(f => f.lane?.ball)).toEqual(['avalanche', 'glacier', 'avalanche']);
  locks.forEach((f, i) => {
    expect(Object.isFrozen(f.lane)).toBe(true);
    expect(entries[i].tick - f.tick).toBe(120);
    expect(entries[i].lane).toEqual(f.lane);
  });
});

it('opens gold after 15 consecutive nearby ticks and cancels the later fallback', () => {
  const run = start();
  until(run, 1860);
  expect(facts(run, 'gold')[0]).toMatchObject({ x: 150, y: 0 });
  run.move(1, 0);
  until(run, 1900);
  expect(run.snapshot().state.opening.nearby).toBe(14);
  run.step();
  expect(run.snapshot().state.opening.drift).toBeNull();
  until(run, 2281);
  const cues = run.drainFacts().reliable.filter(f => f.cause.startsWith('drift-'));
  expect(cues.map(f => [f.tick, f.magnitude])).toEqual([[1901, 6]]);
  expect(run.snapshot().state.energy).toBe(20);
});

it('keeps the director out through boss clearance and respects the world-space crack', () => {
  const run = start();
  until(run, 2999);
  const before = run.snapshot().state.opening.feed;
  expect(before).toBe(4 + 35);
  until(run, 3360);
  const crack = facts(run, 'crack')[0];
  expect(crack.x).toBe(280);
  run.move(-1, 0);
  until(run, 3600);
  expect(facts(run, 'rimejaw')[0]).toMatchObject({ x: crack.x, y: crack.y });
  expect(run.snapshot().state.opening.feed - before).toBe(4);
  expect(run.snapshot().state.director.phase).toBe('boss');
  expect(run.snapshot().draws.events).toBe(0);
  const other = start();
  for (let i = 0; i < 5400; i++) {
    if (other.ordinaryDirectorAllowed) throw new Error('Overlap at ' + i);
    other.step();
  }
  expect(other.ordinaryDirectorAllowed).toBe(true);
  expect(other.snapshot().state.opening.boss).toBeNull();
});

it('seals a death before a cache and retries with fresh entities, cues and streams', async () => {
  const ready: Extract<WinterState, { phase: 'ready' }>[] = [];
  const session = new WinterSession(async () => rules, () => 42, s => {
    if (s.phase === 'ready') ready.push(s);
  });
  await session.start();
  const run = ready[0].run;
  until(run, 719);
  run.drainFacts();
  // Inject lethal HP at the combat seam until task 9 supplies damage.
  run['state'].player.hp = 0;
  run.step();
  expect(run.result?.outcome).toBe('defeat');
  expect(run.step()).toBe(false);
  expect(run.drainFacts().reliable.map(f => f.cause)).toEqual(['defeat']);
  await session.start();
  expect(ready[1].run.snapshot()).toEqual(start().snapshot());
  expect(ready[1].run.drainFacts()).toEqual(start().drainFacts());
});

it('restages a missing shambler and brings a missed drift back to a moving player', () => {
  const run = start();
  until(run, 1679);
  const pool = run['entities'];
  for (const e of pool.ordered()) if (e.id === 'packed_shambler') pool.release(e.ref);
  run.step();
  const elite = facts(run, 'elite-crest')[0];
  expect(pool.get(elite.target!)?.id).toBe('packed_shambler');
  expect(Math.hypot(elite.x, elite.y)).toBeCloseTo(300);
  until(run, 1860);
  run.move(-1, 0);
  until(run, 2220);
  const drift = facts(run, 'drift-waddle')[0];
  expect(drift.x).toBeCloseTo(run.view().x + 220 / 60 - 100);
  until(run, 2280);
  expect(facts(run, 'drift-open')).toHaveLength(1);
});

it('never grants a missed reward from a reused drift slot', () => {
  const run = start();
  until(run, 1860);
  const pool = run['entities'];
  const ref = run.snapshot().state.opening.drift!;
  pool.release(ref);
  const other = pool.add({ kind: 'drifts', id: 'other', x: 0, y: 0, expires: null })!;
  expect(other.slot).toBe(ref.slot);
  until(run, 2281);
  expect(facts(run, 'drift-open')).toHaveLength(0);
  expect(pool.get(other)).toBeTruthy();
  expect(run.snapshot().state.energy).toBe(14);
});
