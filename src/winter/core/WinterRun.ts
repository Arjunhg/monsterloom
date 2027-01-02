import { combat, fire, type CombatCue, type Family } from './Combat';
import { canTake, checkOffers, nextCost } from './Offers';
import type { prepareWinter } from '../data/catalog';
import { digest, Streams } from './determinism';
import { Entities, type Ref } from './Entities';
import { observe, POLICY_VERSION, resolveChoice, type Candidate, type Decision, type Observation } from './policy';

import { HZ, VIEW, openingState, scheduleOpening, settleOpening, type OpeningCue } from './Opening';
export { HZ, VIEW };
type Rules = ReturnType<typeof prepareWinter>;
type Reason = 'user' | 'blur';
type Outcome = 'defeat' | 'boss' | 'dawn';
type Input = Readonly<{ x: number; y: number }>;
export type Command =
  | { kind: 'move'; x: number; y: number }
  | { kind: 'pause' | 'resume'; reason: Reason }
  | { kind: 'choose'; offer: number; index: number };
type Recorded = Readonly<(Command | { kind: 'offer'; options: readonly string[] } |
  { kind: 'decision'; candidates: readonly Candidate[] }) & { tick: number }>;
type Offer = Readonly<{ id: number; partner?: string; options: readonly string[] }>;
type Fact = Readonly<{
  tick: number; sequence: number; kind: 'entrance' | 'warning' | 'transition' | 'choice' | 'outcome' | 'impact';
  family?: Family; ability?: string; source?: Ref; target?: Ref; x: number; y: number; cause: string; magnitude?: number;
  heading?: number; lane?: OpeningCue['lane']; oldForm?: string; newForm?: string; expiry?: number;
}>;

export function direction(x: number, y: number): Input {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { x: 0, y: 0 };
  const scale = 1024 / Math.max(1, Math.hypot(x, y));
  // Round toward zero so a diagonal never exceeds unit speed.
  return { x: Math.trunc(x * scale) || 0, y: Math.trunc(y * scale) || 0 };
}

export function outcome(hp: number, bossKilled: boolean, tick: number, end: number): Outcome | null {
  return hp <= 0 ? 'defeat' : bossKilled ? 'boss' : tick >= end ? 'dawn' : null;
}

function initialState() {
  return {
    tick: 0, opening: openingState(),
    player: { x: 0, y: 0, facing: 1, heading: 0, hp: 100, invulnerableUntil: 90 },
    energy: 0, gathered: 0, spent: 0, ordinary: 0, clearForOffersAt: 0,
    score: 0, result: null as Readonly<{ outcome: Outcome; score: number; tick: number }> | null,
    input: direction(0, 0), paused: { user: false, blur: false },
    nextOffer: 1, offers: [] as Offer[], lastChoice: 0,
    parts: {} as Record<string, number>, recipes: [] as string[],
    previews: {} as Record<string, number>, combo: { count: 0, expires: 0 },
    director: { phase: 'intro' as Observation['phase'], nextTick: 0, hits: 0, kills: 0,
      family: 'none', occupiedLanes: [] as number[], decisions: [] as Decision[] },
    boss: { phase: 0, finalKilled: false },
    statuses: [] as { source: Ref; target: Ref; expires: number }[],
    credits: [] as { serial: number; tick: number; source: Ref; family: Family; ability: string }[],
    chains: [] as { root: number; target: Ref; depth: number }[],
  };
}

export type RunState = ReturnType<typeof initialState>;

export class WinterRun {
  readonly header;
  private readonly state = initialState();
  private readonly streams: Streams;
  private readonly entities: Entities;
  private readonly commands: Recorded[] = [];
  private readonly checkpoints: { tick: number; hash: string }[] = [];
  private reliable: Fact[] = [];
  private impacts: Fact[] = [];
  private sequence = 0;
  private accumulator = 0;

  constructor(private readonly rules: Rules, seed: number) {
    this.header = Object.freeze({ rulesVersion: rules.data.version, manifest: rules.hash,
      seed: seed >>> 0, mode: rules.mode, policyVersion: POLICY_VERSION, view: VIEW });
    this.streams = new Streams(this.header.rulesVersion, this.header.seed);
    this.entities = new Entities(rules.data.caps);
    this.emit('entrance', 'start');
    scheduleOpening(this.state, this.entities, this.streams, this.openingCue);
    fire(this.state, this.entities, rules.data.starter, this.combatCue);
  }

  get rulesDurationTicks() { return this.rules.data.duration * HZ; }
  get tick() { return this.state.tick; }
  get offer(): Offer | undefined { return this.state.offers[0]; }
  get paused() { return !!this.offer || this.state.paused.user || this.state.paused.blur; }
  get result() { return this.state.result; }

  // Presentation reads a small copy. Full state is only cloned for replay diagnostics.
  view() {
    const { player, paused, tick, result } = this.state;
    return Object.freeze({ tick, ...player, ...paused, result, offer: this.offer,
      energy: this.state.energy, cost: nextCost(this.state), kills: this.state.director.kills,
      parts: Object.freeze({ ...this.state.parts }) });
  }

  actors() {
    return this.entities.ordered().map(({ id, x, y, kind }) => ({ id, x, y, kind }));
  }

  snapshot() {
    return { header: this.header, state: structuredClone(this.state), entities: this.entities.snapshot(),
      draws: this.streams.counts() };
  }

  hash() { return digest(this.snapshot()); }

  recording() {
    return { header: this.header, commands: this.commands.slice(), checkpoints: this.checkpoints.slice(),
      decisions: this.state.director.decisions.slice(), tick: this.tick, hash: this.hash() };
  }

  private readonly openingCue = (cue: OpeningCue) => {
    const { player, tick } = this.state;
    if (cue.cause === 'lane-lock' && cue.expiry)
      this.state.clearForOffersAt = cue.expiry + HZ / 2;
    this.reliable.push(Object.freeze({ tick, sequence: this.sequence++, x: player.x, y: player.y,
      kind: 'transition' as const, ...cue }));
  };

  private readonly combatCue = (cue: CombatCue) => {
    const buffer = cue.kind === 'impact' ? this.impacts : this.reliable;
    if (buffer === this.impacts && buffer.length >= 64) return;
    buffer.push(Object.freeze({ tick: this.tick, sequence: this.sequence++, kind: 'transition' as const, ...cue }));
  };

  private emit(kind: Fact['kind'], cause: string, magnitude?: number) {
    const { player, tick } = this.state;
    const fact = Object.freeze({ tick, sequence: this.sequence++, kind, cause, magnitude, x: player.x, y: player.y });
    if (kind !== 'impact') this.reliable.push(fact);
    else if (this.impacts.length < 64) this.impacts.push(fact);
  }

  drainFacts() {
    const batch = { reliable: this.reliable, impacts: this.impacts };
    this.reliable = [];
    this.impacts = [];
    return batch;
  }

  move(x: number, y: number) {
    return this.command({ kind: 'move', ...direction(x, y) });
  }

  command(command: Command): boolean {
    const s = this.state;
    if (s.result) return false;
    switch (command.kind) {
      case 'move': {
        const { x, y } = command;
        if (this.paused || !Number.isInteger(x) || !Number.isInteger(y) || x*x + y*y > 1024 ** 2 ||
            (x === s.input.x && y === s.input.y)) return false;
        s.input = { x, y };
        break;
      }
      case 'pause':
      case 'resume': {
        const { reason } = command;
        const on = command.kind === 'pause';
        if ((reason !== 'blur' && reason !== 'user') || s.paused[reason] === on) return false;
        s.paused[reason] = on;
        if (on) s.input = direction(0, 0);
        this.emit('transition', command.kind + '-' + reason);
        break;
      }
      case 'choose': {
        const offer = this.offer;
        if (!offer || offer.id !== command.offer || !Number.isInteger(command.index) ||
            s.paused.blur || s.paused.user) return false;
        const part = offer.options[command.index];
        if (!part || !canTake(s.parts, part)) return false;
        s.parts[part] = (s.parts[part] ?? 0) + 1;
        s.lastChoice = s.tick;
        s.offers.shift();
        // A prior pick can cap the last remaining option in a queued menu.
        if (s.parts[part] === 5 || Object.keys(s.parts).length === 4) {
          s.offers = s.offers.flatMap(queued => {
            const options = queued.options.filter(id => canTake(s.parts, id));
            return options.length ? [Object.freeze({ ...queued, options: Object.freeze(options) })] : [];
          });
        }
        this.emit('choice', part, offer.id);
        break;
      }
      default: return false;
    }
    this.commands.push(Object.freeze({ ...command, tick: this.tick }));
    return true;
  }

  // Explicit boundary requests are recorded. Generated offers recur during replay.
  queueOffer(options: readonly string[]): boolean {
    const s = this.state;
    if (s.result || !options.length || options.length > 3 || new Set(options).size !== options.length ||
        options.some(id => !this.rules.data.parts.some(p => p.id === id) || !canTake(s.parts, id))) return false;
    const copy = Object.freeze([...options]);
    this.present(copy);
    this.commands.push(Object.freeze({ tick: this.tick, kind: 'offer', options: copy }));
    return true;
  }

  private present(options: readonly string[], partner?: string) {
    const s = this.state;
    s.offers.push(Object.freeze({ id: s.nextOffer++, options: Object.freeze(options), ...(partner ? { partner } : {}) }));
    s.input = direction(0, 0);
  }

  // Scheduling gate for ordinary events and ambient passes. decide() remains
  // the low-level policy seam used independently by replay and policy tests.
  get ordinaryDirectorAllowed() {
    return !this.result && !this.paused && this.tick >= this.state.opening.directorFrom &&
      !this.state.opening.boss;
  }

  // The director supplies only eligible rows. No policy parameter is accepted here.
  decide(candidates: readonly Candidate[]): Decision | null {
    if (this.result || this.paused) return null;
    const s = this.state;
    const d = s.director;
    const view = observe({ tick: s.tick, phase: d.phase, hpBand: Math.ceil(s.player.hp / 10),
      hits: d.hits, kills: d.kills, family: d.family, comboBand: Math.floor(s.combo.count / 5),
      secondsSinceChoice: Math.floor((s.tick - s.lastChoice) / HZ), occupiedLanes: d.occupiedLanes,
      candidates: candidates.filter(row => this.rules.data.events.includes(row.id)) });
    const decision = resolveChoice(view, this.streams.draw('events'));
    this.commands.push(Object.freeze({ tick: this.tick, kind: 'decision', candidates: view.candidates }));
    d.decisions.push(decision);
    if (d.decisions.length > 16) d.decisions.shift();
    return decision;
  }

  // Scale milliseconds before accumulating to avoid rounding 1000/60 down by a tick.
  advance(ms: number): number {
    if (this.paused || this.result || !Number.isFinite(ms) || ms <= 0) return 0;
    this.accumulator += ms * HZ;
    let steps = 0;
    // Carry any debt to the next frame. Never drop an active tick.
    while (this.accumulator >= 1000 - 1e-8 && steps < 8 && !this.paused && !this.result) {
      this.accumulator = Math.max(0, this.accumulator - 1000);
      this.step();
      steps++;
    }
    return steps;
  }

  step(): boolean {
    if (this.paused || this.result) return false;
    const s = this.state;
    s.tick++;
    this.entities.expire(s.tick);
    for (const [id, end] of Object.entries(s.previews)) if (end <= s.tick) delete s.previews[id];
    if (s.combo.expires <= s.tick) s.combo.count = 0;
    if (s.statuses.length) {
      s.statuses = s.statuses.filter(status => status.expires > s.tick &&
        this.entities.get(status.source) && this.entities.get(status.target));
    }
    const p = s.player;
    if (s.tick <= 60 * HZ && p.hp > 0) {
      if (s.input.x || s.input.y) s.opening.heading = Math.atan2(s.input.y, s.input.x);
      scheduleOpening(s, this.entities, this.streams, this.openingCue);
      s.director.occupiedLanes = s.opening.lanes.map(lane => lane.x);
      if (s.opening.boss) s.director.phase = 'boss';
    }
    const boss = s.opening.boss;
    if (boss && (s.tick >= 85 * HZ || !this.entities.get(boss))) {
      if (this.entities.release(boss)) this.openingCue({ cause: 'boss-retreat', target: boss });
      s.opening.boss = null;
      s.opening.directorFrom = s.tick + 5 * HZ;
      s.director.phase = 'relief';
    }
    const previous = { x: p.x, y: p.y };
    if (s.input.x || s.input.y) p.heading = Math.atan2(s.input.y, s.input.x);
    p.x += s.input.x * 220 / (1024 * HZ);
    p.y += s.input.y * 220 / (1024 * HZ);
    if (s.input.x) p.facing = Math.sign(s.input.x);
    const before = s.energy;
    combat(s, this.entities, this.rules.data.starter, previous, this.combatCue);
    const end = outcome(p.hp, s.boss.finalKilled, s.tick, this.rulesDurationTicks);
    if (!end && s.tick <= 60 * HZ) settleOpening(s, this.entities, this.openingCue);
    s.gathered += s.energy - before;
    if (!end) checkOffers(s, this.rules.data, this.streams,
      (ids, partner) => this.present(ids, partner), cost => this.emit('transition', 'conversion', cost));
    if (end) {
      s.result = Object.freeze({ outcome: end, score: s.score, tick: s.tick });
      s.offers.length = 0;
      this.emit('outcome', end, s.score);
    }
    if (end || s.tick % HZ === 0) this.checkpoints.push(Object.freeze({ tick: s.tick, hash: this.hash() }));
    return true;
  }
}

export type Recording = ReturnType<WinterRun['recording']>;

// Replay the ordered boundary calls, including all commands at a paused tick.
// Compare a pair of recordings in lockstep only when diagnosing a mismatch.
export function firstDivergence(rules: Rules, a: Recording, b: Recording): number | null {
  if (a.header.manifest !== rules.hash || digest(a.header) !== digest(b.header)) return 0;
  const playback = (record: Recording) => {
    const run = new WinterRun(rules, record.header.seed);
    let index = 0;
    return (tick: number) => {
      if (run.tick !== tick) return null;
      while (record.commands[index]?.tick === tick) {
        const cmd = record.commands[index++];
        if (cmd.kind === 'offer') {
          if (!run.queueOffer(cmd.options)) return null;
        } else if (cmd.kind === 'decision') {
          if (!run.decide(cmd.candidates)) return null;
        } else if (!run.command(cmd)) return null;
      }
      const hash = run.hash();
      if (tick === record.tick) return hash === record.hash && index === record.commands.length ? hash : null;
      return run.step() ? hash : null;
    };
  };
  const left = playback(a), right = playback(b);
  for (let tick = 0; tick <= Math.min(a.tick, b.tick); tick++) {
    const hash = left(tick);
    if (hash === null || hash !== right(tick)) return tick;
  }
  return a.tick === b.tick ? null : Math.min(a.tick, b.tick) + 1;
}
