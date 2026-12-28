/**
 * Per-session MLEE runtime (living-ecosystem-engine design "P0: Contracts").
 *
 * One instance lives in the game Session (and one per headless worker). It
 * owns everything that outlives a single run: the current RunConfig, the hooks
 * the Sim calls and, in later tasks, the model registry (2.2), the
 * Player_Profile (14.3) and the World_State (18.2). `Sim.restart()` never
 * touches it.
 */
import { DISABLED_RUN_CONFIG, type RunConfig } from './contracts';
import { NULL_AI_HOOKS, type SimAiHooks } from './hooks';

export class MleeRuntime {
  private current: RunConfig = DISABLED_RUN_CONFIG;
  private hooks: SimAiHooks = NULL_AI_HOOKS;
  private runs = 0;

  /** Config of the run being played (or last prepared). */
  get runConfig(): RunConfig {
    return this.current;
  }

  /** Hooks for the run being played (or last prepared). */
  get aiHooks(): SimAiHooks {
    return this.hooks;
  }

  /** Number of runs prepared this session. */
  get preparedRuns(): number {
    return this.runs;
  }

  /**
   * One-line state of the model registry for the debug overlay. Until the
   * registry exists (task 2.2) every feature uses its rule-based fallback.
   */
  get modelSummary(): string {
    return 'none loaded (rule fallbacks)';
  }

  /**
   * Called before every `sim.restart()` with the config for that run. Builds
   * the hooks the Sim will call; each MLEE layer plugs into them as it lands.
   */
  prepareRun(config: RunConfig): RunConfig {
    this.current = config;
    this.hooks = NULL_AI_HOOKS;
    this.runs++;
    return config;
  }
}
