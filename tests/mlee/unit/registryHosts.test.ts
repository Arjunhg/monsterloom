// Feature: living-ecosystem-engine, task 2.2: watchdog, artifact sources and runtime wiring (Req 2.1, 2.4, 2.6)
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { MleeRuntime } from '../../../src/ai/MleeRuntime';
import { isSafeArtifactPath } from '../../../src/ai/registry/artifactSchema';
import { MemoryArtifactSource } from '../../../src/ai/registry/MemoryArtifactSource';
import { ModelRegistry, WATCHDOG_MIN_CALLS } from '../../../src/ai/registry/ModelRegistry';
import { DISABLED_RUN_CONFIG } from '../../../src/ai/contracts';
import { BrowserArtifactSource } from '../../../src/game/mlee/BrowserArtifactSource';
import { FsArtifactSource } from '../../../headless/FsArtifactSource';
import { buildArtifact, factories, FEATURES, setFiles } from '../helpers/artifacts';

/** Registry with a fake millisecond clock; each evaluate of 'slow' takes `slowMs`. */
function timedRegistry(slowMs: number) {
  let now = 0;
  const logs: string[] = [];
  const files = setFiles('s1', [buildArtifact('slow'), buildArtifact('fast')]);
  const reg = new ModelRegistry({
    source: new MemoryArtifactSource(files),
    gameVersion: '1.0.19',
    features: [FEATURES],
    factories: { calibration: (p, m) => factories({ onEvaluate: () => (now += m.modelId === 'slow' ? slowMs : 0.001) }).calibration!(p, m) },
    log: (l) => logs.push(l),
    clock: () => now,
  });
  return { reg, logs };
}

function call(reg: ModelRegistry, id: string, times: number): void {
  const ev = reg.get(id)!;
  const input = new Float32Array(3);
  const out = new Float32Array(1);
  for (let i = 0; i < times; i++) ev.evaluate(input, out);
}

describe('ModelRegistry: browser watchdog', () => {
  it('disables a model over its time budget from the next run, never mid-run', async () => {
    // Calibration budget is 5 µs; each 'slow' call takes 0.05 ms = 50 µs.
    const { reg, logs } = timedRegistry(0.05);
    await reg.load('s1');
    const held = reg.get('slow')!;
    call(reg, 'slow', WATCHDOG_MIN_CALLS + 5);
    call(reg, 'fast', WATCHDOG_MIN_CALLS + 5);

    expect(reg.endRun()).toEqual(['slow']);
    expect(logs.some((l) => l.includes("'slow' disabled from the next run"))).toBe(true);
    // The current run's reference keeps working; the next run's get() falls back.
    const out = new Float32Array(1);
    held.evaluate(new Float32Array([1, 1, 1]), out);
    expect(out[0]).toBe(3);
    expect(reg.get('slow')).toBeNull();
    expect(reg.get('fast')).not.toBeNull();
    expect(reg.report.entries.find((e) => e.modelId === 'slow')?.status).toBe('slow');
    expect(reg.summary()).toBe('s1: 1/2 ok, fallback: slow (slow)');

    // It stays disabled for the session, even after reloading the set.
    await reg.load('s1');
    expect(reg.get('slow')).toBeNull();
    expect(reg.report.entries.find((e) => e.modelId === 'slow')?.status).toBe('slow');
  });

  it('does not judge a model on too few calls, and resets the window every run', async () => {
    const { reg } = timedRegistry(0.05);
    await reg.load('s1');
    call(reg, 'slow', WATCHDOG_MIN_CALLS - 1);
    expect(reg.endRun()).toEqual([]);
    call(reg, 'slow', WATCHDOG_MIN_CALLS - 1);
    expect(reg.endRun()).toEqual([]);
    expect(reg.get('slow')).not.toBeNull();
  });

  it('keeps a model within budget', async () => {
    const { reg } = timedRegistry(0.002); // 2 µs < 5 µs
    await reg.load('s1');
    call(reg, 'slow', 100);
    expect(reg.endRun()).toEqual([]);
  });

  it('without a clock (headless) returns the raw evaluator and never disables', async () => {
    const files = setFiles('s1', [buildArtifact('m')]);
    const reg = new ModelRegistry({ source: new MemoryArtifactSource(files), gameVersion: '1.0.19', features: [FEATURES], factories: factories() });
    await reg.load('s1');
    const a = reg.get('m');
    call(reg, 'm', 1000);
    expect(reg.endRun()).toEqual([]);
    expect(reg.get('m')).toBe(a);
  });
});

describe('artifact paths', () => {
  it('allows index.json and relative lowercase json paths only', () => {
    for (const p of ['index.json', 'threat/1.0.0/manifest.json', 'profiler.json', 'a_b-c/x.v2.json']) expect(isSafeArtifactPath(p), p).toBe(true);
    for (const p of ['../x.json', 'a/../b.json', '/etc/x.json', 'C:/x.json', 'a\\b.json', 'https://x/a.json', 'a/.hidden.json', 'A/b.json', 'a/b.txt', '', 'a//b.json']) {
      expect(isSafeArtifactPath(p), p).toBe(false);
    }
  });
});

describe('FsArtifactSource', () => {
  const root = mkdtempSync(join(tmpdir(), 'mlee-models-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(setFiles('s1', [buildArtifact('threat')]))) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text, 'utf8');
  }
  writeFileSync(join(dirname(root), 'outside.json'), '{}', 'utf8');

  it('loads a set end to end from a folder', async () => {
    const reg = new ModelRegistry({ source: new FsArtifactSource(root), gameVersion: '1.0.19', features: [FEATURES], factories: factories() });
    expect((await reg.load('s1')).entries[0].status).toBe('ok');
    expect(reg.get('threat')).not.toBeNull();
  });

  it('refuses unsafe paths and missing files', async () => {
    const src = new FsArtifactSource(root);
    await expect(src.readText('../outside.json')).rejects.toThrow('unsafe path');
    await expect(src.readText('missing/file.json')).rejects.toThrow();
  });

  it('reads the shipped public/models folder', async () => {
    const reg = new ModelRegistry({ source: new FsArtifactSource('public/models'), gameVersion: '1.0.19' });
    const report = await reg.load('any');
    expect(report.setProblem).toBe("set 'any' is not in index.json");
  });
});

describe('BrowserArtifactSource', () => {
  const response = (status: number, body: string) => ({ ok: status >= 200 && status < 300, status, text: async () => body }) as Response;

  it('fetches relative to the models folder with revalidation', async () => {
    const seen: Array<[string, RequestInit | undefined]> = [];
    const src = new BrowserArtifactSource({
      fetchImpl: (async (url: string, init?: RequestInit) => {
        seen.push([url, init]);
        return response(200, '{"ok":1}');
      }) as unknown as typeof fetch,
    });
    expect(await src.readText('threat/manifest.json')).toBe('{"ok":1}');
    expect(seen[0][0]).toBe('models/threat/manifest.json');
    expect(seen[0][1]?.cache).toBe('no-cache');
    const custom = new BrowserArtifactSource({ baseUrl: 'cdn/models', fetchImpl: (async (u: string) => { seen.push([u, undefined]); return response(200, ''); }) as unknown as typeof fetch });
    await custom.readText('index.json');
    expect(seen[1][0]).toBe('cdn/models/index.json');
  });

  it('rejects HTTP errors, timeouts and unsafe paths (without fetching them)', async () => {
    let fetched = 0;
    const notFound = new BrowserArtifactSource({ fetchImpl: (async () => { fetched++; return response(404, ''); }) as unknown as typeof fetch });
    await expect(notFound.readText('index.json')).rejects.toThrow('HTTP 404');

    const hang = new BrowserArtifactSource({
      timeoutMs: 20,
      fetchImpl: ((_u: string, init?: RequestInit) =>
        new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))) as unknown as typeof fetch,
    });
    await expect(hang.readText('index.json')).rejects.toThrow('timed out after 20 ms');

    const before = fetched;
    await expect(notFound.readText('../secret.json')).rejects.toThrow('unsafe path');
    expect(fetched).toBe(before);
  });
});

describe('MleeRuntime with a registry', () => {
  it('reports the registry state and closes the timing window between runs', async () => {
    const { reg } = timedRegistry(0.05);
    const mlee = new MleeRuntime({ registry: reg });
    expect(mlee.modelSummary).toBe('none loaded (rule fallbacks)');
    await mlee.loadModels('s1');
    expect(mlee.modelSummary).toBe('s1: 2/2 ok');

    mlee.prepareRun(DISABLED_RUN_CONFIG); // first run: nothing to close yet
    call(reg, 'slow', WATCHDOG_MIN_CALLS);
    mlee.prepareRun(DISABLED_RUN_CONFIG); // next run: previous window judged
    expect(reg.get('slow')).toBeNull();
    expect(mlee.modelSummary).toContain('slow (slow)');
  });

  it('without a registry keeps every feature on its fallback', async () => {
    const mlee = new MleeRuntime();
    expect(await mlee.loadModels('s1')).toBeNull();
    expect(mlee.models).toBeNull();
    expect(mlee.modelSummary).toBe('none loaded (rule fallbacks)');
  });
});
