import { SeededRNG } from '../../sim/rng/SeededRNG';

export function fnv(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 0x01000193);
  return hash >>> 0;
}

// Only plain data goes into a snapshot. Object key order is incidental, array order is gameplay.
export function digest(data: unknown): string {
  const json = JSON.stringify(data, (_, value) => {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Non-finite winter state');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
  return fnv(json).toString(16).padStart(8, '0');
}

export const labels = ['spawn', 'drops', 'offers', 'events', 'lanes', 'bosses', 'secrets'] as const;
type Label = typeof labels[number];

export class Streams {
  private readonly streams = new Map<Label, { rng: SeededRNG; draws: number }>();

  constructor(version: string, seed: number) {
    for (const label of labels) {
      const key = [version, seed >>> 0, label].join('/');
      this.streams.set(label, { rng: new SeededRNG(fnv(key) || 1), draws: 0 });
    }
  }

  draw(label: Label): number {
    const stream = this.streams.get(label)!;
    stream.draws++;
    return stream.rng.next() * 0x100000000;
  }

  counts() {
    return Object.fromEntries(labels.map(label => [label, this.streams.get(label)!.draws]));
  }
}
