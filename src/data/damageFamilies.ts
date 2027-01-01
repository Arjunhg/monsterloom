/**
 * Damage families (living-ecosystem-engine task 6.1, Req 3.1, 3.5).
 *
 * Every ability deals exactly one family. Enemies may resist families; the
 * damage system multiplies a hit by `1 − min(resist, MAX_RESIST)`.
 *
 * The identifiers and their order are a stable contract: the numeric family
 * code carried by the damage queue, `enemyHit` events, telemetry and the
 * `resist` array is the index in DAMAGE_FAMILIES. Append only; never reorder
 * or rename (the Snowmageddon mode uses the same terms, tests pin the order).
 */

export const DAMAGE_FAMILIES = ['physical', 'venom', 'flame', 'frost', 'shock'] as const;
export type DamageFamily = (typeof DAMAGE_FAMILIES)[number];

/** Number of families; the per-enemy `resist` array has this stride. */
export const FAMILY_COUNT = DAMAGE_FAMILIES.length;

/** Numeric family code, the index in DAMAGE_FAMILIES. */
export const FAMILY = {
  physical: 0,
  venom: 1,
  flame: 2,
  frost: 3,
  shock: 4,
} as const satisfies Record<DamageFamily, number>;

/** Highest resistance an enemy can have to one family: a hit always keeps at least 40% of its damage. */
export const MAX_RESIST = 0.6;

/** Hit flash and damage number colour per family (0xRRGGBB), by family code. */
export const FAMILY_COLOURS: Readonly<Record<DamageFamily, number>> = {
  physical: 0xffffff,
  venom: 0x7dd66b,
  flame: 0xff8a3d,
  frost: 0x7fe3ff,
  shock: 0xffe14d,
};

export function isDamageFamily(value: unknown): value is DamageFamily {
  return typeof value === 'string' && (DAMAGE_FAMILIES as readonly string[]).includes(value);
}

/** Family name for a numeric code; undefined for codes outside the table. */
export function familyName(code: number): DamageFamily | undefined {
  return DAMAGE_FAMILIES[code];
}
