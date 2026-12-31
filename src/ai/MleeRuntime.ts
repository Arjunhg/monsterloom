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
import type { ModelRegistry } from './registry/ModelRegistry';
import type { LoadReport } from './registry/types';

export interface MleeRuntimeOptions {
  /** Model registry built by the host (browser or headless). Without one, every feature uses its fallback. */
  registry?: ModelRegistry;
}

export class MleeRuntime {
  private current: RunConfig = DISABLED_RUN_CONFIG;
  private hooks: SimAiHooks = NULL_AI_HOOKS;
  private runs = 0;
  /** Model registry, or null when the host provided none. */
  readonly models: ModelRegistry | null;

  constructor(opts: MleeRuntimeOptions = {}) {
    this.models = opts.registry ?? null;
  }

  /**
   * Loads a model set between runs (Req 2.1). Never rejects. Without a
   * registry nothing is loaded and every feature keeps its fallback.
   */
  async loadModels(modelSet: string | null): Promise<LoadReport | null> {
    return this.models ? this.models.load(modelSet) : null;
  }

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

  /** One-line state of the model registry for the debug overlay. */
  get modelSummary(): string {
    return this.models ? this.models.summary() : 'none loaded (rule fallbacks)';
  }

  /**
   * Called before every `sim.restart()` with the config for that run. Builds
   * the hooks the Sim will call; each MLEE layer plugs into them as it lands.
   */
  prepareRun(config: RunConfig): RunConfig {
    // Close the previous run's model timing window; slow models drop out from this run on.
    if (this.runs > 0) this.models?.endRun();
    this.current = config;
    this.hooks = NULL_AI_HOOKS;
    this.runs++;
    return config;
  }
}
