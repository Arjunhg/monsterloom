import type { prepareWinter } from './data/catalog';

type Rules = ReturnType<typeof prepareWinter>;
export type WinterState =
  | { phase: 'closed' | 'loading' | 'error' }
  | { phase: 'ready'; seed: number; rules: Rules };

export class WinterSession {
  private generation = 0;
  private current: WinterState = { phase: 'closed' };

  constructor(
    private readonly load: () => Promise<Rules>,
    private readonly nextSeed: () => number,
    private readonly render: (state: WinterState) => void,
  ) {}

  async start(): Promise<void> {
    if (this.current.phase === 'loading') return;
    const generation = ++this.generation;
    this.current = { phase: 'loading' };
    this.render(this.current);
    try {
      const rules = await this.load();
      if (this.generation !== generation) return;
      this.current = { phase: 'ready', rules, seed: this.nextSeed() >>> 0 };
    } catch {
      if (this.generation !== generation) return;
      this.current = { phase: 'error' };
    }
    this.render(this.current);
  }

  close(): void {
    this.generation++;
    this.current = { phase: 'closed' };
  }
}
