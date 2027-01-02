import type { prepareWinter } from '../data/catalog';
import type { Streams } from './determinism';
import type { RunState } from './WinterRun';
import { HZ } from './Opening';

type Data = ReturnType<typeof prepareWinter>['data'];

export function canTake(parts: Record<string, number>, id: string) {
  return (parts[id] ?? 0) < 5 && (!!parts[id] || Object.keys(parts).length < 4);
}

export function nextCost(s: RunState) {
  return s.opening.paid === 0 ? 6 : s.opening.paid === 6 ? 8 : Math.min(32, 10 + s.ordinary * 2);
}

function shuffle(items: string[], streams: Streams) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(streams.draw('offers') / 0x100000000 * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

// No rerolls. Prefer a recipe that becomes usable with this exact choice.
function options(s: RunState, data: Data, streams: Streams) {
  const first = s.opening.paid === 0;
  const pool = shuffle((first ? data.opening : data.parts.map(p => p.id))
    .filter(id => canTake(s.parts, id)), streams);
  if (first) return { ids: pool };
  const partner = pool.find(id => !s.parts[id] && data.recipes.some(recipe =>
    recipe.requires.some(r => r.part === id) &&
    recipe.requires.every(r => (s.parts[r.part] ?? 0) + Number(id === r.part) >= r.level)));
  const ids: string[] = [];
  const add = (id?: string) => {
    if (id && !ids.includes(id) && ids.length < 3) ids.push(id);
  };
  add(partner);
  add(pool.find(id => s.parts[id]));
  add(pool.find(id => !s.parts[id] && id !== partner));
  pool.forEach(add);
  return { ids: shuffle(ids, streams), partner };
}

export function checkOffers(s: RunState, data: Data, streams: Streams,
  show: (ids: string[], partner?: string) => void, converted: (value: number) => void) {
  const { opening: o, tick } = s;
  const tutorial = o.paid < 14;
  if (s.offers.length || s.result || tick < s.clearForOffersAt) return;
  if (tutorial ? o.gate < (o.paid === 0 ? 1 : 2) :
    !o.ordinaryOffers || tick - s.lastChoice < 4 * HZ) return;
  while (s.energy >= nextCost(s)) {
    const cost = nextCost(s);
    const { ids, partner } = options(s, data, streams);
    s.energy -= cost;
    s.spent += cost;
    if (tutorial) o.paid += cost;
    else s.ordinary++;
    if (ids.length) {
      show(ids, partner);
      return;
    }
    if (s.player.hp < 100) s.player.hp = Math.min(100, s.player.hp + 10);
    else s.score += 25;
    converted(cost);
    if (tutorial) return;
  }
}
