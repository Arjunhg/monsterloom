export const POLICY_VERSION = 'winter-rules-1';

export interface Candidate {
  readonly id: string;
  readonly weight: number;
  readonly parameters?: Readonly<Record<string, number>>;
}
export interface Observation {
  readonly schema: 1;
  readonly tick: number;
  readonly phase: 'intro' | 'build' | 'peak' | 'relief' | 'boss';
  readonly hpBand: number;
  readonly hits: number;
  readonly kills: number;
  readonly family: string;
  readonly comboBand: number;
  readonly secondsSinceChoice: number;
  readonly occupiedLanes: readonly number[];
  readonly candidates: readonly Candidate[];
}

export function observe(input: Omit<Observation, 'schema'>): Observation {
  const ids = new Set<string>();
  let total = 0;
  const candidates = input.candidates.map(({ id, weight, parameters }) => {
    total += weight;
    if (!id || ids.has(id) || !Number.isSafeInteger(weight) || weight <= 0 || total > 0xffffffff ||
        !Object.values(parameters ?? {}).every(Number.isFinite)) throw new Error('Invalid candidate');
    ids.add(id);
    return Object.freeze({ id, weight, parameters: Object.freeze({ ...parameters }) });
  }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const { tick, phase, hpBand, hits, kills, family, comboBand, secondsSinceChoice } = input;
  return Object.freeze({
    schema: 1, tick, phase, hpBand, hits, kills, family, comboBand, secondsSinceChoice,
    occupiedLanes: Object.freeze([...input.occupiedLanes].sort((a, b) => a - b)),
    candidates: Object.freeze(candidates),
  });
}

export function rulesChoice(view: Observation, roll: number): string | null {
  if (!Number.isInteger(roll) || roll < 0 || roll > 0xffffffff) throw new Error('Invalid roll');
  const total = view.candidates.reduce((sum, row) => sum + row.weight, 0);
  let cursor = Math.floor(roll / 0x100000000 * total);
  for (const row of view.candidates) {
    if (cursor < row.weight) return row.id;
    cursor -= row.weight;
  }
  return null;
}

// Boundary for local contract tests and a future adapter. WinterRun never accepts a provider.
export function resolveChoice(view: Observation, roll: number, suggest?: (view: Observation) => unknown) {
  const baseline = rulesChoice(view, roll);
  if (suggest && baseline !== null) {
    try {
      const proposal = suggest(view) as { schema?: unknown; tick?: unknown; id?: unknown } | null;
      if (proposal?.schema === view.schema && proposal.tick === view.tick) {
        const id = proposal.id;
        if (typeof id === 'string' && view.candidates.some(row => row.id === id)) {
          return Object.freeze({ view, roll, baseline, id });
        }
      }
    } catch {
      // A provider cannot force a reroll.
    }
  }
  return Object.freeze({ view, roll, baseline, id: baseline });
}

export type Decision = ReturnType<typeof resolveChoice>;

// Pending lanes can become unsafe between selection and execution.
export function executable(choice: Decision, safe: (id: string) => boolean): string | null {
  if (choice.id !== null && safe(choice.id)) return choice.id;
  if (choice.baseline !== choice.id && choice.baseline !== null && safe(choice.baseline)) return choice.baseline;
  return null;
}
