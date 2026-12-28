/**
 * Per-session MLEE runtime (living-ecosystem-engine design "P0: Contracts").
 *
 * One instance lives in the game Session (and one per headless worker). It
 * owns everything that outlives a single run: the current RunConfig and, in
 * later tasks, the model registry (2.2), the Player_Profile (14.3) and the
 * World_State (18.2). `Sim.restart()` never touches it.
 */
import { DISABLED_RUN_CONFIG, type RunConfig } from './contracts';

export class MleeRuntime {
  private current: RunConfig = DISABLED_RUN_CONFIG;
  private runs = 0;

  /** Config of the run being played (or last prepared). */
  get runConfig(): RunConfig {
    return this.current;
  }

  /** Number of runs prepared this session. */
  get preparedRuns(): number {
    return this.runs;
  }

  /**
   * Called before every `sim.restart()` with the config for that run.
   * Later phases load models and pick the world snapshot here.
   */
  prepareRun(config: RunConfig): RunConfig {
    this.current = config;
    this.runs++;
    return config;
  }
}
