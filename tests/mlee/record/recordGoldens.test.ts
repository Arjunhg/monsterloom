/**
 * Records the MLEE parity baseline (living-ecosystem-engine task 1.1).
 *
 * Skipped in normal test runs. Run it with `npm run goldens:record`
 * (scripts/record-goldens.mjs), which sets MLEE_RECORD_GOLDENS=1.
 * MLEE_GOLDEN_SET picks the output folder (default: ACTIVE_GOLDEN_SET).
 */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  ACTIVE_GOLDEN_SET,
  GOLDEN_CHECKPOINT_EVERY,
  GOLDEN_FORMAT,
  GOLDEN_ROOT,
  GOLDEN_SPECS,
  goldenConfig,
  runScripted,
  toPlain,
} from '../helpers/scripted';

const RECORD = process.env.MLEE_RECORD_GOLDENS === '1';

function git(cmd: string): string {
  try {
    return execSync(`git ${cmd}`, { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

it.skipIf(!RECORD)(
  'records golden parity snapshots',
  () => {
    const set = process.env.MLEE_GOLDEN_SET || ACTIVE_GOLDEN_SET;
    const dir = join(GOLDEN_ROOT, set);
    mkdirSync(dir, { recursive: true });

    const files: string[] = [];
    for (const spec of GOLDEN_SPECS) {
      // Each set records with its own content (goldenConfig: p0 = pre-P1 content, later sets = full config).
      const config = goldenConfig(set);
      const run = toPlain(runScripted(spec, spec.seed, { config }));
      // Record twice in the same process: a recording that isn't reproducible is useless.
      expect(toPlain(runScripted(spec, spec.seed, { config }))).toEqual(run);
      const name = `seed-${spec.seed}.json`;
      writeFileSync(join(dir, name), JSON.stringify(run, null, 1) + '\n', 'utf8');
      files.push(name);
    }

    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    const manifest = {
      format: GOLDEN_FORMAT,
      set,
      specs: GOLDEN_SPECS,
      checkpointEverySec: GOLDEN_CHECKPOINT_EVERY,
      packageVersion: pkg.version,
      commit: git('rev-parse HEAD'),
      // Uncommitted changes under src/ or data at record time (should be empty for a clean baseline).
      srcChanges: git('status --porcelain -- src').split('\n').filter(Boolean),
      recordedAt: new Date().toISOString(),
      files,
    };
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  },
  300_000,
);
