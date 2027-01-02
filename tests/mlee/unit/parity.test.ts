// Feature: living-ecosystem-engine, AI-off parity baseline (task 1.1; Property 1 builds on this in 1.5)
/**
 * Replays the recorded scripted runs and requires the Sim to reproduce them
 * exactly. With MLEE off, any difference here means gameplay changed.
 * Intentional gameplay changes re-record a new golden set (task 6.6 recorded 'p1').
 * Legacy sets replay too, each with the config it was recorded with.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GOLDEN_FORMAT,
  GOLDEN_ROOT,
  GOLDEN_SPECS,
  P1_CONTENT,
  PARITY_GOLDEN_SETS,
  goldenConfig,
  runScripted,
  toPlain,
  type GoldenRun,
} from '../helpers/scripted';

const P1_IDS: readonly string[] = [...P1_CONTENT.bodyParts, ...P1_CONTENT.mutations];
/** Pick labels are `kind:id:rarity:level` (offerLabel). */
const pickId = (label: string): string => label.split(':')[1] ?? '';

for (const set of PARITY_GOLDEN_SETS) {
  const dir = join(GOLDEN_ROOT, set);
  const config = goldenConfig(set);
  const loadGolden = (seed: number): GoldenRun => {
    const file = join(dir, `seed-${seed}.json`);
    if (!existsSync(file)) {
      throw new Error(`Missing golden ${file}. Record the baseline with: npm run goldens:record -- ${set}`);
    }
    return JSON.parse(readFileSync(file, 'utf8')) as GoldenRun;
  };

  describe(`MLEE parity against golden set '${set}'`, () => {
    it('has a manifest that matches the spec list and format', () => {
      const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
      expect(manifest.format).toBe(GOLDEN_FORMAT);
      expect(manifest.set).toBe(set);
      expect(manifest.specs).toEqual(toPlain(GOLDEN_SPECS));
    });

    it('covers the content the baseline is meant to protect', () => {
      const runs = GOLDEN_SPECS.map((s) => loadGolden(s.seed));
      const sum = (f: (r: GoldenRun) => number) => runs.reduce((n, r) => n + f(r), 0);
      expect(runs.some((r) => r.final.snapshot.outcome === 'defeat')).toBe(true);
      expect(runs.some((r) => r.final.snapshot.outcome === 'victory')).toBe(true);
      expect(runs.some((r) => r.coverage.bossSpawned)).toBe(true);
      expect(sum((r) => r.coverage.mutations)).toBeGreaterThan(0);
      expect(sum((r) => r.coverage.merges)).toBeGreaterThan(0);
      expect(sum((r) => r.coverage.swarmWarnings)).toBeGreaterThan(0);
      expect(sum((r) => r.coverage.frenzyStarts)).toBeGreaterThan(0);
      expect(sum((r) => r.coverage.bloodMoonStarts)).toBeGreaterThan(0);
      expect(sum((r) => r.coverage.tokens)).toBeGreaterThan(0);

      // The P1 damage-family content is either fully covered (p1 and later) or absent (p0).
      const picked = new Set(runs.flatMap((r) => r.final.picks.map(pickId)));
      const hasP1Content = config.bodyParts.some((p) => P1_IDS.includes(p.id));
      for (const id of P1_IDS) expect(picked.has(id), `${set} picks ${id}`).toBe(hasP1Content);
    });

    // Reverse order on purpose: results must not depend on which runs came first in the process.
    for (const spec of [...GOLDEN_SPECS].reverse()) {
      it(`seed ${spec.seed} (${spec.seconds}s${spec.god ? ', god' : ''}) reproduces the recorded run`, () => {
        const golden = loadGolden(spec.seed);
        expect({ seed: golden.seed, seconds: golden.seconds, god: golden.god }).toEqual(spec);
        const live = toPlain(runScripted(spec, golden.scriptSeed, { config }));
        // Cheap, specific comparisons first so a failure points at the first difference.
        expect(live.final.tick).toBe(golden.final.tick);
        expect(live.final.picks).toEqual(golden.final.picks);
        expect(live.final.rngProbe).toEqual(golden.final.rngProbe);
        expect(live.checkpoints).toEqual(golden.checkpoints);
        expect(live).toEqual(golden);
      }, 120_000);
    }
  });
}
