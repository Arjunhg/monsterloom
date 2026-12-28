/**
 * MLEE tuning: rates, intervals and budgets (living-ecosystem-engine design
 * "Components" and "Performance budgets"). Data only, so later phases and the
 * offline research (Req 13.5) change numbers here through reviewed commits.
 */
import type { AiMode, ModelKind } from '../ai/contracts';

export interface MleeTuning {
  /**
   * AI mode for normal runs when no dev override is given. Stays 'disabled'
   * until the adaptive layers exist and have been play-checked; competitive
   * runs ignore it and are never adaptive.
   */
  readonly defaultNormalMode: AiMode;
  /** Player telemetry samples per simulated second (Req 4.2). */
  readonly sampleHz: number;
  /** Threat feature/model evaluations per simulated second (Req 10.4). */
  readonly threatHz: number;
  /** Length of one Play_Window for the profiler, in simulated seconds (Req 9.1). */
  readonly windowSec: number;
  /** Player_Profile smoothing (Req 9.5). */
  readonly profile: { readonly alpha: number; readonly minWindows: number };
  /** Encounter_Director decision spacing and variety rules (Req 14.2, 14.4). */
  readonly director: {
    readonly minDecisionGapSec: number;
    readonly maxRepeats: number;
    readonly explorationFloor: number;
    readonly weightMin: number;
    readonly weightMax: number;
  };
  /** Tactic selection rhythm and hysteresis (Req 15.4). */
  readonly tactics: {
    readonly intervalSec: number;
    readonly minHoldSec: number;
    readonly switchMargin: number;
    readonly maxControlled: number;
  };
  /**
   * Model cost budgets (Req 2.4, 23.1). `costOps` is a static operation count
   * from the artifact; `micros` is the browser watchdog's average-time limit
   * per evaluation. A model over its costOps budget is rejected at load.
   */
  readonly budgets: Readonly<Record<ModelKind, { readonly costOps: number; readonly micros: number }>>;
  /** Average MLEE cost per Sim step, as a fraction of the baseline step (Req 23.1). */
  readonly maxStepOverhead: number;
}

export const MLEE: MleeTuning = {
  defaultNormalMode: 'disabled',
  sampleHz: 2,
  threatHz: 1,
  windowSec: 30,
  profile: { alpha: 0.15, minWindows: 4 },
  director: { minDecisionGapSec: 15, maxRepeats: 2, explorationFloor: 0.05, weightMin: 0.4, weightMax: 2.5 },
  tactics: { intervalSec: 0.5, minHoldSec: 1.5, switchMargin: 0.15, maxControlled: 12 },
  budgets: {
    gmm: { costOps: 5_000, micros: 20 },
    kmeans: { costOps: 2_000, micros: 20 },
    trees: { costOps: 6_000, micros: 50 },
    calibration: { costOps: 256, micros: 5 },
    mlp: { costOps: 12_000, micros: 15 },
    'linear-ts': { costOps: 4_000, micros: 100 },
  },
  maxStepOverhead: 0.1,
};
