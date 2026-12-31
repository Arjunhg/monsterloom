import { describe, expect, it } from 'vitest';
import { GAME_CONFIG } from '../../src/data';
import { Sim, SIM_STEP } from '../../src/sim/Sim';
import { spawnEnemy } from '../../src/sim/entities';
import { resolveLevelUp, resolveToken } from '../../src/sim/systems/EnergySystem';
import { applyOffer, drawOffers } from '../../src/sim/upgrades/UpgradeSystem';

type Style = 'script' | 'idle' | 'circle';
type Variant = { count: number; radius: number; pickup: number };
const milestones = ['kill', 'hit', 'level', 'offer', 'mutation', 'frenzy', 'death'] as const;
type RecordTicks = Partial<Record<typeof milestones[number], number>>;

// Match the historical movement script. Its private mulberry32 stream must
// never advance a gameplay RNG or depend on optional MLEE test helpers.
function movement(seed: number) {
  let a = (seed ^ 0x5eed5eed) >>> 0;
  function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  let remaining = 0, x = 0, y = 0;
  return () => {
    if (remaining === 0) {
      const angle = random() * 2 * Math.PI;
      const roll = random();
      const speed = roll < 0.15 ? 0 : roll < 0.4 ? 0.5 : 1;
      x = Math.cos(angle) * speed;
      y = Math.sin(angle) * speed;
      remaining = 20 + Math.floor(random() * 70);
    }
    remaining--;
    return { x, y };
  };
}

function measure(seed: number, style: Style, variant?: Variant) {
  const config = structuredClone(GAME_CONFIG);
  if (variant) {
    const starter = config.bodyParts.find(part => part.starter)!;
    Object.assign(starter.levels[0], { damage: 12, cooldown: 0.45, count: 3 });
    config.balance.player.pickupRadius = variant.pickup;
  }
  const sim = new Sim({ seed, config });
  const s = sim.state;
  if (variant) {
    const imp = config.enemies.findIndex(enemy => enemy.id === 'imp');
    if (imp < 0) throw new Error('Missing opening imp');
    for (let i = 0; i < variant.count; i++) {
      const angle = i * Math.PI * 2 / variant.count;
      if (spawnEnemy(s, imp, s.player.x + variant.radius * Math.cos(angle),
        s.player.y + variant.radius * Math.sin(angle)) < 0) throw new Error('Opening pool full');
    }
  }
  const next = movement(seed);
  const ticks: RecordTicks = {};
  const limit = Math.round((variant ? 20 : 60) / SIM_STEP);
  for (let tick = 1; tick <= limit && !s.outcome; tick++) {
    const t = (tick - 1) * SIM_STEP;
    if (style === 'script') {
      const { x, y } = next();
      sim.setInput(x, y);
    } else if (style === 'circle') sim.setInput(Math.cos(t * 1.2), Math.sin(t * 1.2));
    sim.stepOnce(SIM_STEP);
    if (s.stats.kills) ticks.kill ??= tick;
    if (s.player.hp < config.balance.player.hp) ticks.hit ??= tick;
    if (s.outcome === 'defeat') ticks.death = tick;
    if (s.frenzy.activeLeft > 0) ticks.frenzy ??= tick;
    // A pickup can cross the threshold on the fatal tick without a playable menu.
    if (s.energy.pendingLevelUps) ticks.level ??= tick;
    if (s.energy.pendingLevelUps && s.paused === 'menu') ticks.offer ??= tick;
    let menus = 0;
    while (s.paused === 'menu' && !s.outcome) {
      if (++menus > 1000) throw new Error('Unresolved menu, seed ' + seed);
      const [first] = drawOffers(s, s.rng.upgrades, 3);
      if (first) applyOffer(s, first);
      if (s.energy.pendingLevelUps) resolveLevelUp(s);
      else resolveToken(s);
    }
    if (s.build.mutations.size) ticks.mutation ??= tick;
  }
  return ticks;
}

function summarize(rows: RecordTicks[]) {
  // Nearest ranks over ALL starts. Missing observations sort after the cutoff.
  const report = milestones.map(key => {
    const values = rows.flatMap(row => row[key] ?? []).sort((a, b) => a - b);
    const seconds = [24, 49, 74].map(i =>
      values[i] === undefined ? '-' : (values[i] * SIM_STEP).toFixed(1));
    return [key, ...seconds, rows.length - values.length].join(' ');
  });
  // Contact and damage precede the energy menu within a Classic tick.
  const hurt = rows.filter(r => r.hit !== undefined && r.hit <= (r.offer ?? Infinity));
  const ties = hurt.filter(r => r.hit === r.offer);
  const noOffer = hurt.filter(r => r.offer === undefined);
  report.push('hurt by offer or cutoff: ' + hurt.length + ', ties: ' + ties.length +
    ', hurt without offer: ' + noOffer.length);
  return report.join('\n');
}

const cases: { name: string; style: Style; variant?: Variant }[] = [
  { name: 'script', style: 'script' },
  { name: 'idle', style: 'idle' },
  { name: 'circle', style: 'circle' },
  { name: 'four', style: 'script', variant: { count: 4, radius: 280, pickup: 140 } },
  { name: 'five', style: 'script', variant: { count: 5, radius: 280, pickup: 170 } },
  { name: 'eight', style: 'script', variant: { count: 8, radius: 230, pickup: 165 } },
];

// Historical measurements are tied to the recorded Classic revision. Keep the
// expensive study opt-in so later Classic balance changes can be measured too.
describe.runIf(process.env.SNOW_BASELINE === '1')('Classic opening audit', () => {
  it.each(cases)('$name', ({ name, style, variant }) => {
    const rows = Array.from({ length: 100 }, (_, i) => measure(i + 1, style, variant));
    console.log(name + '  Q1 median Q3 missing\n' + summarize(rows));
    rows.forEach((row, index) => {
      if (row.level !== row.offer) {
        expect(row.death).toBe(row.level);
        console.log('Threshold on fatal tick', index + 1, row.level);
      }
    });
    expect(rows[0]).toEqual(measure(1, style, variant));
    expect(rows.some(row => row.kill !== undefined)).toBe(true);
  }, 120_000);
});

it('keeps missing observations in the denominator and counts same-tick damage first', () => {
  const rows = Array.from({ length: 100 }, (_, i) =>
    i < 49 ? { hit: 60, offer: 60 } : { hit: 120 });
  expect(summarize(rows)).toContain('offer 1.0 - - 51');
  expect(summarize(rows)).toContain('hurt by offer or cutoff: 100, ties: 49, hurt without offer: 51');
});
