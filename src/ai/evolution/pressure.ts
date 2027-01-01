/**
 * Selection pressure recorded during a run (living-ecosystem-engine task 6.2, Req 12.1).
 *
 * Per enemy (type, variant): spawns, deaths (kills by the player), summed
 * lifetime of the killed ones, damage taken per damage family, and damage
 * dealt to the player. The evolution step (P6) turns this into fitness and
 * directed mutation after the run; telemetry (P2) reports the totals.
 *
 * Fed by `spawnEnemy`, `DamageSystem` and `damagePlayer`. It only records:
 * nothing in the Sim reads it, so it can't change gameplay. It records only
 * when the run's AI mode isn't `disabled` (no MLEE work in the baseline game).
 * Fixed-size typed arrays, reset in place, no allocation per call.
 */
import { FAMILY_COUNT } from '../../data/damageFamilies';

/** Genome variants per species (design: K = 4). Variant 0 is the base species. */
export const MAX_VARIANTS = 4;

export class PressureAccumulator {
  readonly typeCount: number;
  /** Recording is on for this run. */
  enabled = false;
  /** Indexed by slot = type × MAX_VARIANTS + variant. */
  readonly spawns: Uint32Array;
  readonly deaths: Uint32Array;
  /** Sum of (death time − spawn time) in seconds over the killed enemies. */
  readonly lifetime: Float64Array;
  /** Damage taken after resistance and the wide-view boost; index slot × FAMILY_COUNT + family. */
  readonly damageTaken: Float64Array;
  readonly damageToPlayer: Float64Array;
  /** Damage to the player with no enemy source (sourceType −1). */
  otherDamageToPlayer = 0;

  constructor(typeCount: number) {
    this.typeCount = Math.max(0, typeCount | 0);
    const slots = this.typeCount * MAX_VARIANTS;
    this.spawns = new Uint32Array(slots);
    this.deaths = new Uint32Array(slots);
    this.lifetime = new Float64Array(slots);
    this.damageTaken = new Float64Array(slots * FAMILY_COUNT);
    this.damageToPlayer = new Float64Array(slots);
  }

  /** Clears every counter for a new run and sets whether this run records. */
  reset(enabled: boolean): void {
    this.enabled = enabled;
    this.spawns.fill(0);
    this.deaths.fill(0);
    this.lifetime.fill(0);
    this.damageTaken.fill(0);
    this.damageToPlayer.fill(0);
    this.otherDamageToPlayer = 0;
  }

  /** Slot for (type, variant), or −1 when out of range. */
  slot(type: number, variant: number): number {
    if (!(type >= 0 && type < this.typeCount && variant >= 0 && variant < MAX_VARIANTS)) return -1;
    return (type | 0) * MAX_VARIANTS + (variant | 0);
  }

  recordSpawn(type: number, variant: number): void {
    if (!this.enabled) return;
    const s = this.slot(type, variant);
    if (s >= 0) this.spawns[s]++;
  }

  recordDeath(type: number, variant: number, lifetimeSec: number): void {
    if (!this.enabled) return;
    const s = this.slot(type, variant);
    if (s < 0) return;
    this.deaths[s]++;
    if (lifetimeSec > 0) this.lifetime[s] += lifetimeSec;
  }

  recordDamageTaken(type: number, variant: number, family: number, amount: number): void {
    if (!this.enabled || !(amount > 0) || !(family >= 0 && family < FAMILY_COUNT)) return;
    const s = this.slot(type, variant);
    if (s >= 0) this.damageTaken[s * FAMILY_COUNT + family] += amount;
  }

  recordDamageToPlayer(type: number, variant: number, amount: number): void {
    if (!this.enabled || !(amount > 0)) return;
    const s = this.slot(type, variant);
    if (s >= 0) this.damageToPlayer[s] += amount;
    else this.otherDamageToPlayer += amount;
  }

  /** Damage a (type, variant) took from one family (tests, telemetry). */
  damageFrom(type: number, variant: number, family: number): number {
    const s = this.slot(type, variant);
    return s >= 0 && family >= 0 && family < FAMILY_COUNT ? this.damageTaken[s * FAMILY_COUNT + family] : 0;
  }
}
