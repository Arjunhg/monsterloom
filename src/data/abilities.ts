/**
 * Ability table (living-ecosystem-engine task 6.1, Req 3.2, 3.4).
 *
 * One entry per damage-dealing ability, with a unique numeric index that the
 * damage queue carries as its `source`:
 *
 * - body parts first, index = position in `config.bodyParts` (as before);
 * - then mutations, index = bodyParts.length + position in `config.mutations`
 *   (this replaces the shared source 255 every mutation used);
 * - NO_SOURCE (255) = not an ability (e.g. a test push, or unknown).
 *
 * Indices are per config and shift when content is added, so anything that
 * outlives a run (telemetry, datasets) should also record the ability `id`,
 * which is stable.
 */
import type { BodyPartDef } from './bodyParts';
import { FAMILY, type DamageFamily } from './damageFamilies';
import type { MutationRecipe } from './mutations';

/** Source value for damage that no ability dealt. */
export const NO_SOURCE = 255;
/** Sources are stored in a Uint8Array and 255 is reserved, so at most 255 abilities. */
export const MAX_ABILITIES = 255;

export interface AbilityEntry {
  /** Source index carried by the damage queue. */
  readonly index: number;
  /** Body part id or mutation recipe id. */
  readonly id: string;
  readonly kind: 'part' | 'mutation';
  readonly family: DamageFamily;
  /** Numeric family code (index in DAMAGE_FAMILIES). */
  readonly familyCode: number;
}

export interface AbilityTable {
  readonly entries: readonly AbilityEntry[];
  readonly partCount: number;
  /** Source index of the body part at `partIndex` in config.bodyParts. */
  partSource(partIndex: number): number;
  /** Source index of the mutation at `mutationIndex` in config.mutations. */
  mutationSource(mutationIndex: number): number;
  /** Entry for a part id, a mutation id or a mutation's abilityId, or undefined. */
  byId(id: string): AbilityEntry | undefined;
  /** Source index for a part id, mutation id or mutation abilityId; NO_SOURCE when unknown. */
  sourceOf(id: string): number;
  /** Numeric family code for a source index; physical for NO_SOURCE or unknown indices. */
  familyOf(source: number): number;
}

export function buildAbilityTable(bodyParts: readonly BodyPartDef[], mutations: readonly MutationRecipe[]): AbilityTable {
  const entries: AbilityEntry[] = [];
  for (const p of bodyParts) {
    entries.push({ index: entries.length, id: p.id, kind: 'part', family: p.family, familyCode: FAMILY[p.family] ?? FAMILY.physical });
  }
  for (const m of mutations) {
    entries.push({ index: entries.length, id: m.id, kind: 'mutation', family: m.family, familyCode: FAMILY[m.family] ?? FAMILY.physical });
  }
  if (entries.length > MAX_ABILITIES) {
    throw new Error(`ability table has ${entries.length} entries; at most ${MAX_ABILITIES} fit a source byte`);
  }
  const ids = new Map(entries.map((e) => [e.id, e]));
  // Mutation runtimes know their abilityId; it usually equals the recipe id.
  mutations.forEach((m, i) => {
    if (!ids.has(m.abilityId)) ids.set(m.abilityId, entries[bodyParts.length + i]);
  });
  const families = Uint8Array.from(entries, (e) => e.familyCode);
  const partCount = bodyParts.length;
  return {
    entries,
    partCount,
    partSource: (i) => (i >= 0 && i < partCount ? i : NO_SOURCE),
    mutationSource: (i) => (i >= 0 && partCount + i < entries.length ? partCount + i : NO_SOURCE),
    byId: (id) => ids.get(id),
    sourceOf: (id) => ids.get(id)?.index ?? NO_SOURCE,
    familyOf: (source) => (source < families.length ? families[source] : FAMILY.physical),
  };
}

const CACHE = new WeakMap<object, AbilityTable>();

/** The ability table for a config, built once per config object. */
export function abilityTable(config: { bodyParts: readonly BodyPartDef[]; mutations: readonly MutationRecipe[] }): AbilityTable {
  let t = CACHE.get(config);
  if (!t) {
    t = buildAbilityTable(config.bodyParts, config.mutations);
    CACHE.set(config, t);
  }
  return t;
}
