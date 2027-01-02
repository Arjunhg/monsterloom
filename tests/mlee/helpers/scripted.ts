/**
 * Deterministic scripted runs for MLEE parity tests (living-ecosystem-engine task 1.1).
 *
 * A run is fully defined by (sim seed, script seed, seconds): the input script
 * uses its own local PRNG, so it never touches the Sim's RNG streams and keeps
 * producing the same inputs even if SeededRNG changes. Upgrade menus are
 * resolved the way UpgradeScene does (level-ups before tokens), always picking
 * offer 0, so the run exercises the upgrade stream deterministically.
 */
import { Sim, SIM_STEP, type SimSnapshot } from '../../../src/sim/Sim';
import type { RunState } from '../../../src/sim/RunState';
import { applyOffer, drawOffers, type UpgradeOffer } from '../../../src/sim/upgrades/UpgradeSystem';
import { resolveLevelUp, resolveToken } from '../../../src/sim/systems/EnergySystem';
import { EventType } from '../../../src/sim/EventBus';
import type { RunConfig } from '../../../src/ai/contracts';
import { GAME_CONFIG, type GameConfig } from '../../../src/data';
import type { SimAiHooks } from '../../../src/ai/hooks';

/** Bump only when the golden file layout changes (not when gameplay changes). */
export const GOLDEN_FORMAT = 1;

/**
 * Golden set the parity and hooks tests compare against, under tests/fixtures/mlee/golden/.
 * 'p1' = recorded in task 6.6 with the damage-family content (full GAME_CONFIG).
 * An intentional gameplay change records a new set and switches this constant.
 */
export const ACTIVE_GOLDEN_SET = 'p1';
/**
 * Older sets that still replay, each with the config it was recorded with
 * (see goldenConfig). 'p0' = the pre-MLEE game: replaying it with P1 content
 * stripped proves the old content still plays exactly as before. Drop a set
 * here (and its folder) once a change intentionally alters the content it covers.
 */
export const LEGACY_GOLDEN_SETS: readonly string[] = ['p0'];
/** Every set the parity test replays, active first. */
export const PARITY_GOLDEN_SETS: readonly string[] = [ACTIVE_GOLDEN_SET, ...LEGACY_GOLDEN_SETS];
export const GOLDEN_ROOT = 'tests/fixtures/mlee/golden';

export interface GoldenSpec {
  seed: number;
  seconds: number;
  /**
   * Refill hp before every step, like the dev `?god=1` flag in GameScene.
   * Damage is still applied (playerHurt, invulnerability), the run just can't end in defeat.
   */
  god: boolean;
}

/**
 * The parity baseline. Mortal runs cover the death path; god runs survive long
 * enough to reach later content: elites, v2 monsters, swarm events (first at
 * 2:45), Frenzy, Blood Moon, merges and mutations. The two full nights cover the
 * boss (7:30) and the dawn victory (545 s so the 540 s dawn is reached).
 */
export const GOLDEN_SPECS: readonly GoldenSpec[] = [
  { seed: 1, seconds: 60, god: false },
  { seed: 2, seconds: 60, god: false },
  { seed: 3, seconds: 60, god: false },
  { seed: 7, seconds: 60, god: false },
  { seed: 42, seconds: 200, god: true },
  { seed: 99, seconds: 200, god: true },
  { seed: 123, seconds: 200, god: true },
  { seed: 2024, seconds: 200, god: true },
  { seed: 31337, seconds: 200, god: true },
  { seed: 65535, seconds: 200, god: true },
  { seed: 777777, seconds: 545, god: true },
  { seed: 4294967295, seconds: 545, god: true },
];
export const GOLDEN_SEEDS: readonly number[] = GOLDEN_SPECS.map((s) => s.seed);
/** A snapshot is kept every this many simulated seconds, besides the final one. */
export const GOLDEN_CHECKPOINT_EVERY = 20;

/** mulberry32: local to the script so it is independent of src/sim/rng. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface InputScript {
  /** Movement vector for the next fixed step. Call once per step, in order. */
  next(): { x: number; y: number };
}

/**
 * Seeded heading changes: hold a heading and speed for 20–89 steps, then pick
 * new ones. Speed is 0 (stand still), 0.5 or 1 so the script covers idle,
 * partial-stick and full-speed movement.
 */
export function createInputScript(scriptSeed: number): InputScript {
  const rand = mulberry32(scriptSeed ^ 0x5eed5eed);
  let left = 0;
  const v = { x: 0, y: 0 };
  return {
    next() {
      if (left <= 0) {
        const angle = rand() * Math.PI * 2;
        const speedRoll = rand();
        const speed = speedRoll < 0.15 ? 0 : speedRoll < 0.4 ? 0.5 : 1;
        v.x = Math.cos(angle) * speed;
        v.y = Math.sin(angle) * speed;
        left = 20 + Math.floor(rand() * 70);
      }
      left--;
      return v;
    },
  };
}

/** Stable label for an offer, for the pick log. */
export function offerLabel(o: UpgradeOffer): string {
  const id = o.partId ?? o.mutationId ?? '-';
  return `${o.kind}:${id}:${o.rarity}:${o.toLevel ?? '-'}`;
}

/**
 * Resolves every pending menu like UpgradeScene: level-ups before tokens,
 * offer 0 each time. Returns the labels of the applied offers.
 */
export function autoResolveMenus(state: RunState, picks: string[]): void {
  let guard = 0;
  while (state.paused === 'menu' && state.outcome === null) {
    if (++guard > 1000) throw new Error('autoResolveMenus: menu did not close');
    const offers = drawOffers(state, state.rng.upgrades, 3);
    const offer = offers[0];
    if (offer) {
      applyOffer(state, offer);
      picks.push(offerLabel(offer));
    }
    if (state.energy.pendingLevelUps > 0) resolveLevelUp(state);
    else resolveToken(state);
  }
}

/**
 * Intermediate state, kept small: the snapshot without the per-enemy list,
 * plus an FNV-1a hash of that list. It shows *when* two runs first diverge.
 */
export interface GoldenCheckpoint {
  tick: number;
  snapshot: Omit<SimSnapshot, 'enemies'>;
  enemyCount: number;
  enemiesHash: string;
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function checkpointOf(tick: number, snap: SimSnapshot): GoldenCheckpoint {
  const { enemies, ...rest } = snap;
  return { tick, snapshot: rest, enemyCount: enemies.length, enemiesHash: fnv1a(JSON.stringify(enemies)) };
}

export interface GoldenRun {
  format: number;
  seed: number;
  scriptSeed: number;
  seconds: number;
  god: boolean;
  /** Sanity counters so a golden set that stops covering content is noticed. */
  coverage: {
    playerHurt: number;
    merges: number;
    mutations: number;
    swarmWarnings: number;
    bossSpawned: boolean;
    frenzyStarts: number;
    bloodMoonStarts: number;
    tokens: number;
    maxEnemies: number;
  };
  checkpoints: GoldenCheckpoint[];
  final: {
    tick: number;
    snapshot: SimSnapshot;
    picks: string[];
    stats: { damageDealt: number; bonusKills: number; surgeKills: number; bestNoDamageSec: number };
    frenzy: { meter: number; activeLeft: number };
    bloodMoon: { starts: number[]; active: boolean };
    /**
     * Next value of each RNG stream after the run. If any code starts drawing
     * from a stream it didn't use before (e.g. AI code drawing from `spawn`),
     * these change even when the visible state happens to match.
     */
    rngProbe: { spawn: number; drops: number; upgrades: number; ai: number };
  };
}

/**
 * Content MLEE P1 adds (damage families). The `p0` goldens were recorded
 * before it existed, so they replay with it removed from the config: that
 * still proves the old content plays exactly as before. `p1` (task 6.6) is
 * recorded with the full config.
 */
export const P1_CONTENT = {
  bodyParts: ['ember_lung', 'rime_gland'],
  mutations: ['hellmaw', 'glacier_ribs'],
} as const;

const configs = new Map<string, GameConfig>();

/** The config a golden set was recorded with (one object per set, so caches keyed by config stay valid). */
export function goldenConfig(set: string = ACTIVE_GOLDEN_SET): GameConfig {
  let cfg = configs.get(set);
  if (!cfg) {
    cfg =
      set === 'p0'
        ? {
            ...GAME_CONFIG,
            bodyParts: GAME_CONFIG.bodyParts.filter((p) => !(P1_CONTENT.bodyParts as readonly string[]).includes(p.id)),
            mutations: GAME_CONFIG.mutations.filter((m) => !(P1_CONTENT.mutations as readonly string[]).includes(m.id)),
          }
        : GAME_CONFIG;
    configs.set(set, cfg);
  }
  return cfg;
}

/** Optional setup for a scripted run (parity under observe/adaptive, later phases). */
export interface ScriptedOptions {
  runConfig?: RunConfig;
  aiHooks?: SimAiHooks;
  /** Game config; default: the one the active golden set was recorded with. */
  config?: GameConfig;
}

/** Plays one scripted run on a fresh Sim and returns its golden record. */
export function runScripted(spec: GoldenSpec, scriptSeed = spec.seed, opts: ScriptedOptions = {}): GoldenRun {
  const { seed, seconds, god } = spec;
  const config = opts.config ?? goldenConfig();
  const sim = new Sim({ seed, assertFinite: true, runConfig: opts.runConfig, aiHooks: opts.aiHooks, config });
  const state = sim.state;
  const script = createInputScript(scriptSeed);
  const totalTicks = Math.round(seconds / SIM_STEP);
  const checkpointEvery = Math.round(GOLDEN_CHECKPOINT_EVERY / SIM_STEP);
  const checkpoints: GoldenCheckpoint[] = [];
  const picks: string[] = [];
  const coverage: GoldenRun['coverage'] = {
    playerHurt: 0,
    merges: 0,
    mutations: 0,
    swarmWarnings: 0,
    bossSpawned: false,
    frenzyStarts: 0,
    bloodMoonStarts: 0,
    tokens: 0,
    maxEnemies: 0,
  };
  const countEvent = (type: number): void => {
    if (type === EventType.playerHurt) coverage.playerHurt++;
    else if (type === EventType.merge) coverage.merges++;
    else if (type === EventType.mutation) coverage.mutations++;
    else if (type === EventType.swarmWarning) coverage.swarmWarnings++;
    else if (type === EventType.bossSpawn) coverage.bossSpawned = true;
    else if (type === EventType.frenzyStarted) coverage.frenzyStarts++;
    else if (type === EventType.bloodMoonStarted) coverage.bloodMoonStarts++;
    else if (type === EventType.tokenCollected) coverage.tokens++;
  };

  let tick = 0;
  while (tick < totalTicks && state.outcome === null) {
    autoResolveMenus(state, picks);
    if (state.outcome !== null) break;
    if (god) state.player.hp = state.player.maxHp;
    const v = script.next();
    sim.setInput(v.x, v.y);
    sim.stepOnce(SIM_STEP);
    tick++;
    // Events are only consumed by presentation code; drain them so the bus never overflows.
    state.events.drain(countEvent);
    if (state.enemies.count > coverage.maxEnemies) coverage.maxEnemies = state.enemies.count;
    if (tick % checkpointEvery === 0 && tick < totalTicks) checkpoints.push(checkpointOf(tick, sim.snapshot()));
  }
  autoResolveMenus(state, picks);
  state.events.drain(countEvent);

  return {
    format: GOLDEN_FORMAT,
    seed: state.seed,
    scriptSeed,
    seconds,
    god,
    coverage,
    checkpoints,
    final: {
      tick,
      snapshot: sim.snapshot(),
      picks,
      stats: {
        damageDealt: state.stats.damageDealt,
        bonusKills: state.stats.bonusKills,
        surgeKills: state.stats.surgeKills,
        bestNoDamageSec: state.stats.bestNoDamageSec,
      },
      frenzy: { meter: state.frenzy.meter, activeLeft: state.frenzy.activeLeft },
      bloodMoon: { starts: [...state.bloodMoon.starts], active: state.bloodMoon.active },
      rngProbe: {
        spawn: state.rng.spawn.next(),
        drops: state.rng.drops.next(),
        upgrades: state.rng.upgrades.next(),
        ai: state.rng.ai.next(),
      },
    },
  };
}

/** JSON round trip so recorded and live values compare the same way (Float32 → double is exact). */
export function toPlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
