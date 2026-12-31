/**
 * Browser ArtifactSource (living-ecosystem-engine task 2.2).
 *
 * Reads model files from `models/` next to the game build (Vite copies
 * `public/models/` there). Lives outside `src/ai` because it uses `fetch`,
 * which the engine boundary (task 1.4) keeps out of the simulation and AI code.
 */
import { isSafeArtifactPath } from '../../ai/registry/artifactSchema';
import type { ArtifactSource } from '../../ai/registry/types';

export interface BrowserArtifactSourceOptions {
  /** URL of the models folder, relative to the page (default `models/`, matches Vite `base: './'`). */
  baseUrl?: string;
  /** Per-file timeout in ms (default 5000). */
  timeoutMs?: number;
  /** Injected for tests; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

export class BrowserArtifactSource implements ArtifactSource {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: BrowserArtifactSourceOptions = {}) {
    const base = opts.baseUrl ?? 'models/';
    this.baseUrl = base.endsWith('/') ? base : `${base}/`;
    this.timeoutMs = opts.timeoutMs ?? 5000;
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  async readText(path: string): Promise<string> {
    if (!isSafeArtifactPath(path)) throw new Error(`refused unsafe path '${path}'`);
    const controller = typeof AbortController === 'undefined' ? null : new AbortController();
    const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : null;
    try {
      // `no-cache` revalidates, so a redeploy with new models isn't hidden by a stale copy.
      const res = await this.fetchImpl(this.baseUrl + path, { cache: 'no-cache', signal: controller?.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      if (controller?.signal.aborted) throw new Error(`timed out after ${this.timeoutMs} ms`);
      throw e;
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }
}
