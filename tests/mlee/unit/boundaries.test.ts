// Feature: living-ecosystem-engine, task 1.4: import and API boundaries (Req 2.6, 23.4)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALLOWLIST, BOUNDARY_ROOTS, boundaryFiles, checkRepo, findViolations } from '../helpers/boundaries';

const ROOT = resolve('.');
/** A file inside the boundary, used for checker self-tests. */
const PROBE = 'src/ai/probe.ts';
const check = (source: string) => findViolations(PROBE, source, ROOT);
const details = (source: string) => check(source).map((v) => `${v.rule}:${v.detail}`);

describe('engine boundary (src/sim, src/ai, src/data)', () => {
  it('scans a non-trivial set of files in every root', () => {
    const files = boundaryFiles(ROOT);
    for (const root of BOUNDARY_ROOTS) expect(files.some((f) => f.startsWith(root + '/'))).toBe(true);
    // 74 files when this test was written; a big drop means a root moved or the walk broke.
    expect(files.length).toBeGreaterThan(60);
  });

  it('has no imports or browser/clock APIs that would break headless or desktop builds', () => {
    const violations = checkRepo(ROOT);
    const report = violations.map((v) => `${v.file}:${v.line} [${v.rule}] ${v.detail}`).join('\n');
    expect(report, `Boundary violations:\n${report}`).toBe('');
  });

  it('every allowlist entry is still needed and documented', () => {
    for (const entry of ALLOWLIST) {
      expect(entry.reason.length).toBeGreaterThan(20);
      // Re-check the file without the allowlist by scanning a copy under a different name.
      const source = readFileSync(resolve(ROOT, entry.file), 'utf8');
      const raw = findViolations(entry.file.replace(/\.ts$/, '.unlisted.ts'), source, ROOT);
      expect(raw.some((v) => v.detail === entry.detail), `${entry.file} no longer needs '${entry.detail}'`).toBe(true);
    }
  });
});

describe('boundary checker', () => {
  it('flags forbidden imports', () => {
    expect(
      details(
        [
          "import Phaser from 'phaser';",
          "import { RundotGameAPI } from '@series-inc/rundot-game-sdk';",
          "import { getSession } from '../game/Session';",
          "import type { Settings } from '../game/Session';",
          "import { x } from '../scenes/GameScene';",
          "export { y } from '../render/textures';",
          "const m = import('../platform/RundotPlatform');",
        ].join('\n'),
      ),
    ).toEqual([
      "import:package 'phaser'",
      "import:package '@series-inc/rundot-game-sdk'",
      "import:'../game/Session' → src/game/Session",
      "import:'../game/Session' → src/game/Session",
      "import:'../scenes/GameScene' → src/scenes/GameScene",
      "import:'../render/textures' → src/render/textures",
      "import:'../platform/RundotPlatform' → src/platform/RundotPlatform",
    ]);
  });

  it('allows imports between sim, ai and data', () => {
    expect(
      details(
        [
          "import { MLEE } from '../data/mlee';",
          "import { GAME_CONFIG } from '../data';",
          "import type { SimContext } from '../sim/SimContext';",
          "import { NULL_AI_HOOKS } from './hooks';",
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('flags browser globals, import.meta and nondeterminism', () => {
    expect(
      details(
        [
          'const w = window.innerWidth;',
          'document.body.append(x);',
          'const env = import.meta.env.DEV;',
          'const r = Math.random();',
          'const t = Date.now();',
          'const p = performance.now();',
          'const d = new Date();',
          'setTimeout(() => 0, 5);',
          'const g = globalThis.crypto;',
        ].join('\n'),
      ),
    ).toEqual([
      'global:window',
      'global:document',
      'import.meta:import.meta',
      'nondeterminism:Math.random',
      'nondeterminism:Date.now',
      'nondeterminism:performance.now',
      'nondeterminism:new Date',
      'global:setTimeout',
      'global:globalThis',
    ]);
  });

  it('ignores comments, strings, property names and local declarations', () => {
    expect(
      details(
        [
          '// window.innerWidth and Math.random() in a comment',
          '/* document.body, import.meta.env */',
          "const label = 'window';",
          'const s = state.window + view.document;',
          'const o = { window: 1, location: 2 };',
          'interface V { navigator: number }',
          'function f(location: number) { return location; }',
          'const fetch = (u: string) => u; fetch("x");',
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('reports the line of each violation', () => {
    const v = check('const a = 1;\n\nconst w = window;\n');
    expect(v).toEqual([{ file: PROBE, line: 3, rule: 'global', detail: 'window' }]);
  });
});
