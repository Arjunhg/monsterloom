import type { Entities, Ref } from './Entities';
import type { Streams } from './determinism';

export const HZ = 60;
export const VIEW = Object.freeze({ width: 720, height: 1560 });
const minute = 60 * HZ;
type Point = { x: number; y: number };
type Lane = Point & { ball: 'avalanche' | 'glacier'; entry: number; harmless: boolean };
export type OpeningCue = Partial<Point> & {
  cause: string; target?: Ref; expiry?: number; magnitude?: number;
  lane?: Readonly<Lane>; heading?: number; kind?: 'transition' | 'warning';
};
type Emit = (cue: OpeningCue) => void;

export function openingState() {
  return {
    heading: 0, feed: 0, budget: 0, traffic: 1,
    gate: 0, paid: 0, ordinaryOffers: false,
    chasers: [] as Ref[], lanes: [] as Lane[], drift: null as Ref | null, nearby: 0,
    crack: null as Point | null, boss: null as Ref | null,
    directorFrom: 90 * HZ, // latest Rimejaw retreat (85s) + 5s clearance
  };
}
type State = ReturnType<typeof openingState>;
type Run = { tick: number; player: Point; energy: number; opening: State };

// Offers debit the balance and advance paid in task 10. Until then, reserve
// the first six so an unspent first cache cannot pay for both lessons.
export function fillCache(run: Run, gate: 1 | 2, emit: Emit) {
  const missing = Math.max(0, (gate === 1 ? 6 : 14) - run.opening.paid - run.energy);
  if (!missing) return;
  run.energy += missing;
  emit({ cause: 'snow-cache', magnitude: missing });
}

function offset(p: Point, angle: number, distance: number): Point {
  return { x: p.x + distance * Math.cos(angle), y: p.y + distance * Math.sin(angle) };
}

// The camera follows the player in an unbounded world. Keep marked sites
// inside the current playfield, including a margin for their silhouettes.
function ahead(p: Point, angle: number, distance: number): Point {
  const site = offset(p, angle, distance);
  const clamp = (v: number, c: number, size: number) =>
    Math.max(c - size / 2 + 48, Math.min(c + size / 2 - 48, v));
  return { x: clamp(site.x, p.x, VIEW.width), y: clamp(site.y, p.y, VIEW.height) };
}

function stage(pool: Entities, id: string, p: Point, emit: Emit, required = true) {
  const kind = id === 'rimejaw' ? 'boss' : id === 'gold' ? 'drifts' :
    id === 'burrower' ? 'special' : 'regular';
  const body = { kind, id, x: p.x, y: p.y, expires: null } as const;
  let target = pool.add(body);
  if (!target && required) {
    // Oldest slot first, including when a minimal 12-slot pool stages the ring.
    const oldest = pool.ordered().find(e => e.kind === kind);
    if (oldest) {
      pool.release(oldest.ref);
      emit({ cause: 'retreat', target: oldest.ref, x: oldest.x, y: oldest.y });
      target = pool.add(body);
    }
  }
  if (target) emit({ cause: id, target, x: p.x, y: p.y });
  return target;
}

function feed(run: Run, pool: Entities, streams: Streams, emit: Emit) {
  const { tick, opening: o, player: p } = run;
  let id: string;
  if (tick >= 3 * HZ && tick < 8 * HZ && tick % 90 === 0) {
    id = o.feed % 2 ? 'packed_shambler' : 'snow_imp';
  } else if (tick >= 25 * HZ && tick < minute) {
    // D09 bodies/s = 1.1 + .009t. Integer numerator in units of
    // 1/(1000 * HZ * HZ * 4) bodies allows exact quarter traffic.
    const unit = 1000 * HZ * HZ * 4;
    o.budget += (1100 * HZ + 9 * tick) * (4 * o.traffic);
    if (o.budget < unit) return;
    o.budget -= unit;
    const roll = streams.draw('spawn') / 0x100000000 * 82;
    id = roll < 40 ? 'snow_imp' : roll < 70 ? 'packed_shambler' : 'burrower';
  } else return;
  const side = o.feed++ % 2 ? -1 : 1;
  const y = p.y + (streams.draw('spawn') / 0x100000000 - 0.5) * (VIEW.height - 96);
  stage(pool, id, { x: p.x + side * (VIEW.width / 2 + 48), y }, emit, false);
}

function warn(lane: Lane, emit: Emit) {
  emit({ kind: 'warning', cause: 'lane-lock', x: lane.x, y: lane.y,
    lane: Object.freeze({ ...lane }), expiry: lane.entry });
}

function enter(o: State, emit: Emit) {
  const lane = o.lanes.shift()!;
  emit({ cause: 'lane-entry', x: lane.x, y: lane.y, lane: Object.freeze({ ...lane }) });
}

function clearCircle(pool: Entities, center: Point) {
  for (const e of pool.ordered()) {
    if (e.kind !== 'regular') continue;
    const dx = e.x - center.x, dy = e.y - center.y;
    if (Math.hypot(dx, dy) < 144) Object.assign(e, offset(center, Math.atan2(dy, dx), 144));
  }
}

function chaserSite(p: Point, index: number): Point {
  return { x: p.x + 60, y: p.y - 190 - index * 70 };
}

// Stage these beats before movement and combat. Only active ticks reach here.
export function scheduleOpening(run: Run, pool: Entities, streams: Streams, emit: Emit) {
  const { tick, player: p, opening: o } = run;
  if (tick > minute) return;
  if (tick === 50 * HZ) o.traffic = 0.25;
  feed(run, pool, streams, emit);
  const top = p.y - VIEW.height / 2;
  // During the harmless staging second, keep the lesson pack aligned with
  // the player. At the warning both pack and path become world anchored.
  if (tick > 12 * HZ && tick <= 13 * HZ) {
    o.chasers.forEach((ref, i) => {
      const body = pool.get(ref);
      if (body) Object.assign(body, chaserSite(p, i));
    });
  }
  switch (tick) {
    case 0:
      for (let i = 0; i < 5; i++) stage(pool, 'snow_imp', offset(p, i * Math.PI * 2 / 5, 280), emit);
      break;
    case 5 * HZ:
      emit({ cause: 'ridge', ...ahead(p, o.heading, 150) });
      break;
    case 8 * HZ:
    case 21 * HZ:
      o.gate++;
      emit({ cause: 'offer-window', magnitude: o.gate, expiry: tick + (o.gate === 1 ? 4 : 3) * HZ });
      break;
    case 11 * HZ:
      emit({ cause: 'pull-drops' });
      break;
    case 12 * HZ:
      for (let i = 0; i < 6; i++) {
        const ref = stage(pool, 'snow_imp', chaserSite(p, i), emit);
        if (ref) o.chasers.push(ref);
      }
      stage(pool, 'burrower', { x: p.x - 220, y: p.y - 300 }, emit);
      break;
    case 13 * HZ: {
      o.chasers.length = 0;
      const lane: Lane = { ball: 'avalanche', x: p.x + 60, y: top, entry: 15 * HZ, harmless: true };
      o.lanes.push(lane);
      warn(lane, emit);
      break;
    }
    case 15 * HZ:
    case 42 * HZ:
    case 45 * HZ:
      enter(o, emit);
      break;
    case 18 * HZ:
      emit({ kind: 'warning', cause: 'ring-warning', heading: o.heading, expiry: 20 * HZ });
      break;
    case 20 * HZ:
      emit({ cause: 'ring', heading: o.heading, magnitude: 100 });
      for (let i = 0; i < 12; i++) {
        const angle = o.heading + (50 + 260 * i / 11) * Math.PI / 180;
        stage(pool, 'snow_imp', offset(p, angle, 310), emit);
      }
      break;
    case 25 * HZ:
      emit({ cause: 'fusion-check', expiry: tick + 6 * HZ });
      break;
    case 28 * HZ: {
      const target = pool.ordered().find(e => e.id === 'packed_shambler')?.ref ??
        stage(pool, 'packed_shambler', ahead(p, o.heading, 300), emit);
      if (target) {
        const e = pool.get(target)!;
        emit({ cause: 'elite-crest', target, x: e.x, y: e.y });
      }
      break;
    }
    case 31 * HZ:
      o.drift = stage(pool, 'gold', ahead(p, o.heading, 150), emit);
      break;
    case 32 * HZ:
      o.ordinaryOffers = true;
      emit({ cause: 'ordinary-offers' });
      break;
    case 37 * HZ: {
      const drift = o.drift && pool.get(o.drift);
      if (drift) {
        Object.assign(drift, ahead(p, o.heading, 100));
        emit({ cause: 'drift-waddle', target: drift.ref, x: drift.x, y: drift.y, expiry: 38 * HZ });
      }
      break;
    }
    case 40 * HZ:
      // Lock both paths together. Even expanded by 30 on each side the
      // centre corridor is 168 units wide. Never follow the camera afterwards.
      for (const side of [-1, 1]) {
        const lane: Lane = { ball: side < 0 ? 'glacier' : 'avalanche', x: p.x + side * 180,
          y: top, entry: (side < 0 ? 42 : 45) * HZ, harmless: false };
        o.lanes.push(lane);
        for (let i = 0; i < 4; i++)
          stage(pool, 'snow_imp', { x: lane.x, y: p.y - 320 + 70 * i }, emit);
      }
      warn(o.lanes[0], emit);
      break;
    case 43 * HZ:
      warn(o.lanes[0], emit);
      break;
    case 50 * HZ:
      emit({ cause: 'traffic', magnitude: o.traffic });
      break;
    case 52 * HZ:
      emit({ cause: 'boss-shadow', expiry: 56 * HZ });
      break;
    case 56 * HZ:
      o.crack = ahead(p, o.heading, 280);
      clearCircle(pool, o.crack);
      emit({ kind: 'warning', cause: 'crack', ...o.crack, expiry: minute });
      break;
    case minute:
      clearCircle(pool, o.crack!);
      o.boss = stage(pool, 'rimejaw', o.crack!, emit);
      if (o.boss) emit({ kind: 'warning', cause: 'charge-tell', ...o.crack!, target: o.boss, expiry: tick + 2 * HZ });
      break;
  }
}

// After collection and terminal arbitration. An earlier hit/ball opener
// releases the same generation, so a stale reference cannot pay twice.
export function settleOpening(run: Run, pool: Entities, emit: Emit) {
  const { tick, opening: o, player: p } = run;
  if (tick === 12 * HZ) fillCache(run, 1, emit);
  if (tick === 24 * HZ) fillCache(run, 2, emit);
  if (!o.drift) return;
  const drift = pool.get(o.drift);
  if (!drift) { o.drift = null; return; }
  o.nearby = Math.hypot(drift.x - p.x, drift.y - p.y) <= 54 ? o.nearby + 1 : 0;
  if (o.nearby < 15 && tick < 38 * HZ) return;
  pool.release(o.drift);
  run.energy += 6;
  emit({ cause: 'drift-open', target: o.drift, x: drift.x, y: drift.y, magnitude: 6 });
  o.drift = null;
}
