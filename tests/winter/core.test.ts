import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Sim, SIM_STEP } from '../../src/sim/Sim';
import { deriveRunConfig } from '../../src/ai/runConfig';
import { labels, Streams } from '../../src/winter/core/determinism';
import { Entities } from '../../src/winter/core/Entities';
import { executable, observe, resolveChoice, rulesChoice } from '../../src/winter/core/policy';
import { direction, firstDivergence, outcome, WinterRun } from '../../src/winter/core/WinterRun';
import { prepareWinter, winterCatalog } from '../../src/winter/data/catalog';

const rules = prepareWinter(winterCatalog(), 'normal', () => true);
const seed = fc.integer({ min: 0, max: 0xffffffff });
const candidates = rules.data.events.map((id, i) => ({ id, weight: i + 1 }));

function play(n: number, fps: number, x: number, y: number, low: boolean) {
  const run = new WinterRun(rules, n);
  for (let second = 0; second < 3; second++) {
    if (second === 1) {
      run.queueOffer(rules.data.opening);
      run.command({ kind: 'pause', reason: 'blur' });
      run.advance(42_000);
      run.command({ kind: 'resume', reason: 'blur' });
      run.command({ kind: 'choose', offer: run.offer!.id, index: n % 3 });
    }
    run.move(second === 2 ? -x : x, y);
    run.decide(candidates);
    for (let frame = 0; frame < fps; frame++) {
      run.advance(1000 / fps);
      if (!low || frame % 5 === 0) run.drainFacts();
    }
  }
  return run.recording();
}

// Feature: winter-jam-snowmageddon, Property 1: Replay
it('agrees at 30, 60 and 120 Hz, independent of presentation consumption', () => {
  fc.assert(fc.property(seed, fc.integer({ min: -2, max: 2 }), fc.integer({ min: -2, max: 2 }),
    (n, x, y) => {
      const ref = play(n, 60, x, y, false);
      expect(ref.checkpoints.map(c => c.tick)).toEqual([60, 120, 180]);
      expect(play(n, 30, x, y, true)).toEqual(ref);
      expect(play(n, 120, x, y, false)).toEqual(ref);
    }), { numRuns: 100 });
}, 30000);

it('can replay frozen commands and locate the first changed input tick', () => {
  const ref = play(17, 30, 1, 1, false);
  const copy = structuredClone(ref);
  expect(firstDivergence(rules, ref, copy)).toBeNull();
  const choice = copy.commands.find(c => c.kind === 'choose')!;
  copy.commands[copy.commands.indexOf(choice)] = { ...choice, index: 0 };
  expect(firstDivergence(rules, ref, copy)).toBe(60);
});

// Feature: winter-jam-snowmageddon, Property 2: Isolation
it('interleaves Classic and competitive simulations without changing their streams or state', () => {
  fc.assert(fc.property(seed, fc.constantFrom('normal', 'daily-ranked', 'challenge', 'duel'),
    fc.constantFrom('disabled', 'adaptive', 'observe'), (n, mode, ai) => {
      const runConfig = deriveRunConfig(mode, { ai });
      const classic = new Sim({ seed: n, runConfig });
      const control = new Sim({ seed: n, runConfig });
      const winter = new WinterRun(rules, n);
      for (let i = 0; i < 120; i++) {
        classic.stepOnce(SIM_STEP);
        winter.step();
        if (i === 60) winter.decide(candidates);
        control.stepOnce(SIM_STEP);
      }
      expect(classic.snapshot()).toEqual(control.snapshot());
      expect(classic.state.rng).toEqual(control.state.rng);
      const cold = new WinterRun(rules, n);
      for (let i = 0; i < 120; i++) {
        cold.step();
        if (i === 60) cold.decide(candidates);
      }
      expect(winter.hash()).toBe(cold.hash());
    }), { numRuns: 100 });
}, 30000);

it('locks versioned first draws and isolates the seven streams', () => {
  const streams = new Streams('snow-1', 42);
  expect(labels.map(label => streams.draw(label))).toEqual([803467759, 481239862, 3307093092, 4055385320, 2627324695, 3173788085, 114852742]);
  const other = new Streams('snow-1', 42);
  other.draw('spawn');
  other.draw('spawn');
  expect(other.draw('events')).toBe(4055385320);
});

it('recycles slots without inheriting references or entering the same iteration', () => {
  const pool = new Entities({ ...rules.data.caps, regular: 2 });
  const body = { kind: 'regular', id: 'imp', x: 0, y: 0, expires: 12 } as const;
  const first = pool.add(body)!;
  const second = pool.add(body)!;
  expect(pool.add(body)).toBeNull();
  expect(pool.release(first)).toBe(true);
  const next = pool.add(body)!;
  expect(next.slot).toBe(first.slot);
  expect(pool.release(first)).toBe(false);
  expect(pool.ordered().map(e => e.ref)).toEqual([second, next]);
  pool.expire(11);
  expect(pool.get(next)).toBeTruthy();
  pool.expire(12);
  expect(pool.get(next)).toBeNull();
});

it('preserves nested pauses and rejects stale or double selections', () => {
  const run = new WinterRun(rules, 99);
  run.move(1, 0);
  run.advance(1000 / 120);
  run.command({ kind: 'pause', reason: 'user' });
  run.command({ kind: 'pause', reason: 'blur' });
  run.command({ kind: 'resume', reason: 'blur' });
  expect(run.advance(60_000)).toBe(0);
  run.command({ kind: 'resume', reason: 'user' });
  expect(run.advance(1000 / 120)).toBe(1);
  expect(run.view().x).toBe(0);
  expect(run.queueOffer(['unknown'])).toBe(false);
  run.queueOffer(rules.data.opening);
  run.queueOffer(['glacier_maw']);
  const cmd = { kind: 'choose', offer: 1, index: 0 } as const;
  expect(run.command(cmd)).toBe(true);
  expect(run.command(cmd)).toBe(false);
  expect(run.offer?.id).toBe(2);
  expect(run.step()).toBe(false);
  expect(run.command({ ...cmd, offer: 2 })).toBe(true);
  expect(run.step()).toBe(true);
  const batch = run.drainFacts();
  expect(batch.reliable.filter(f => f.kind === 'choice')).toHaveLength(2);
  expect(batch.reliable.every(Object.isFrozen)).toBe(true);
  expect(run.drainFacts().reliable).toHaveLength(0);
});

it('revalidates queued menus when an earlier selection caps the part', () => {
  const run = new WinterRun(rules, 22);
  for (let id = 1; id <= 6; id++) expect(run.queueOffer(['glacier_maw'])).toBe(true);
  run.queueOffer(['glacier_maw', 'aurora_eye']);
  for (let id = 1; id <= 5; id++) expect(run.command({ kind: 'choose', offer: id, index: 0 })).toBe(true);
  expect(run.offer).toEqual({ id: 7, options: ['aurora_eye'] });
  expect(run.command({ kind: 'choose', offer: 7, index: 0 })).toBe(true);
  expect(run.step()).toBe(true);
});

it('normalizes travel and retains active frame debt', () => {
  expect(direction(NaN, 1)).toEqual({ x: 0, y: 0 });
  const run = new WinterRun(rules, 0);
  run.move(1, -1);
  expect(run.advance(500)).toBe(8);
  for (let i = 0; i < 30; i++) run.advance(1000 / 60);
  expect(run.tick).toBe(60);
  expect(Math.hypot(run.view().x, run.view().y)).toBeLessThanOrEqual(220);
  expect(Math.hypot(run.view().x, run.view().y)).toBeGreaterThan(219);
});

it('gives defeat precedence and seals the terminal snapshot exactly once', () => {
  expect(outcome(0, true, 18000, 18000)).toBe('defeat');
  expect(outcome(1, true, 18000, 18000)).toBe('boss');
  const hashes = [30, 60, 120].map(fps => {
    const run = new WinterRun(rules, 77);
    run.move(1, 0);
    for (let i = 0; i < fps * 300; i++) {
      if (run.offer) {
        run.command({ kind: 'choose', offer: run.offer.id, index: 0 });
        run.move(1, 0);
      }
      run.advance(1000 / fps);
    }
    expect(run.result).toMatchObject({ outcome: 'dawn', tick: 18000 });
    expect(run.result!.score).toBeGreaterThan(0);
    const before = run.hash();
    expect(run.move(-1, 0)).toBe(false);
    expect(run.queueOffer(['glacier_maw'])).toBe(false);
    expect(run.decide(candidates)).toBeNull();
    expect(run.step()).toBe(false);
    expect(run.hash()).toBe(before);
    expect(run.drainFacts().reliable.filter(f => f.kind === 'outcome')).toHaveLength(1);
    return run.recording().checkpoints;
  });
  expect(hashes[0]).toEqual(hashes[1]);
  expect(hashes[0]).toEqual(hashes[2]);
}, 30000);

describe('winter decision boundary', () => {
  const view = observe({ phase: 'build', tick: 85, hpBand: 8, hits: 0, kills: 2,
    comboBand: 0, family: 'ice', secondsSinceChoice: 5, occupiedLanes: [3, 1], candidates });

  // Feature: winter-jam-snowmageddon, Property 10: Policy
  it('falls back to the precomputed answer with exactly one draw', () => {
    fc.assert(fc.property(seed, n => {
      const streams = new Streams('snow-1', n);
      const roll = streams.draw('events');
      const expected = resolveChoice(view, roll);
      for (const fake of [
        () => undefined, () => ({}), () => { throw new Error('offline'); },
        () => ({ schema: 1, tick: 84, id: candidates[0].id }),
        () => ({ schema: 2, tick: 85, id: candidates[0].id }),
        () => ({ schema: 1, tick: 85, id: 'missing' }),
        () => Promise.resolve(candidates[0].id),
        () => { Object.assign(view.candidates[0], { weight: 100 }); },
      ]) expect(resolveChoice(view, roll, fake)).toEqual(expected);
      expect(streams.counts().events).toBe(1);
      const run = new WinterRun(rules, n);
      const result = run.decide([...candidates].reverse())!;
      expect(result.id).toBe(expected.id);
      expect(run.decide([])?.id).toBeNull();
      expect(run.snapshot().draws.events).toBe(2);
    }), { numRuns: 100 });
  });

  it('locks eligibility and permits only safe actions at execution', () => {
    expect(Object.isFrozen(view.occupiedLanes)).toBe(true);
    expect(Object.isFrozen(view.candidates[0].parameters)).toBe(true);
    expect(rulesChoice(view, 0)).toBe(view.candidates[0].id);
    expect(rulesChoice(view, 0xffffffff)).toBe(view.candidates.at(-1)!.id);
    const proposal = resolveChoice(view, 0, () => ({ schema: 1, tick: 85, id: candidates[0].id }));
    expect(executable(proposal, () => false)).toBeNull();
    expect(executable(proposal, id => id === proposal.baseline)).toBe(proposal.baseline);
    expect(() => observe({ ...view, candidates: [candidates[0], candidates[0]] })).toThrow();
  });
});
