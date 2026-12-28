/**
 * Import and API boundary checker for MLEE (living-ecosystem-engine task 1.4, Req 2.6, 23.4).
 *
 * `src/sim`, `src/ai` and `src/data` must run unchanged in the browser, in the
 * headless Node runner and in a future desktop build. So they may only import
 * each other, may not touch browser or Vite globals, and may not read the wall
 * clock or unseeded randomness (that would break determinism and parity).
 *
 * Files are parsed with the TypeScript compiler, so comments, strings and
 * property names (e.g. `state.window`) never count as violations.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

/** Folders that must stay engine-only. */
export const BOUNDARY_ROOTS = ['src/sim', 'src/ai', 'src/data'] as const;

/** Globals that only exist in a browser (or a bundler) and must not be used. */
export const BANNED_GLOBALS: readonly string[] = [
  'window',
  'document',
  'navigator',
  'location',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'Image',
  'HTMLElement',
  'HTMLCanvasElement',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'setTimeout',
  'setInterval',
  'alert',
  'Phaser',
  'globalThis',
  'crypto',
];

/** `object.member` reads that break determinism (wall clock, unseeded randomness). */
export const BANNED_MEMBERS: readonly string[] = ['Math.random', 'Date.now', 'performance.now'];

export interface Violation {
  file: string;
  line: number;
  rule: 'import' | 'global' | 'nondeterminism' | 'import.meta';
  detail: string;
}

/**
 * Known, justified exceptions. Each entry allows one rule/detail in one file.
 * Keep this list short; every entry needs a reason.
 */
export const ALLOWLIST: ReadonlyArray<{ file: string; detail: string; reason: string }> = [
  {
    file: 'src/sim/rng/SeededRNG.ts',
    detail: 'globalThis',
    reason: 'newSeed() reads globalThis.crypto to pick a seed when none is given; not used during a run',
  },
  {
    file: 'src/sim/rng/SeededRNG.ts',
    detail: 'Math.random',
    reason: 'newSeed() fallback when crypto is unavailable; the chosen seed is recorded, so the run stays reproducible',
  },
];

function toPosix(p: string): string {
  return p.split(sep).join('/');
}

/** Collects every name declared in the file, so local variables don't count as globals. */
function declaredNames(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isBindingElement(node) ||
        ts.isImportSpecifier(node) ||
        ts.isImportClause(node) ||
        ts.isNamespaceImport(node)) &&
      node.name &&
      ts.isIdentifier(node.name)
    ) {
      names.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return names;
}

/** True when the identifier is used as a value reference, not a property or member name. */
function isReference(id: ts.Identifier): boolean {
  const p = id.parent;
  if (!p) return true;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if (ts.isPropertyAssignment(p) && p.name === id) return false;
  if (ts.isPropertyDeclaration(p) && p.name === id) return false;
  if (ts.isPropertySignature(p) && p.name === id) return false;
  if (ts.isMethodDeclaration(p) && p.name === id) return false;
  if (ts.isMethodSignature(p) && p.name === id) return false;
  if (ts.isQualifiedName(p) && p.right === id) return false;
  if (ts.isEnumMember(p) && p.name === id) return false;
  if (ts.isGetAccessor(p) || ts.isSetAccessor(p)) return p.name !== id;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) return false;
  return true;
}

/**
 * Finds boundary violations in one source file. `file` is the repo-relative
 * path (used to resolve relative imports); `repoRoot` is the absolute root.
 */
export function findViolations(file: string, source: string, repoRoot: string): Violation[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const out: Violation[] = [];
  const declared = declaredNames(sf);
  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const rootsAbs = BOUNDARY_ROOTS.map((r) => resolve(repoRoot, r));

  const checkSpecifier = (node: ts.Node, spec: string): void => {
    if (!spec.startsWith('.')) {
      out.push({ file, line: lineOf(node), rule: 'import', detail: `package '${spec}'` });
      return;
    }
    const target = resolve(repoRoot, dirname(file), spec);
    const inside = rootsAbs.some((r) => target === r || target.startsWith(r + sep));
    if (!inside) {
      out.push({ file, line: lineOf(node), rule: 'import', detail: `'${spec}' → ${toPosix(relative(repoRoot, target))}` });
    }
  };

  const visit = (node: ts.Node): void => {
    // Static imports and re-exports (type-only included: they couple the layers too).
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      if (ts.isStringLiteral(node.moduleSpecifier)) checkSpecifier(node, node.moduleSpecifier.text);
    }
    // Dynamic import('…') and require('…').
    if (ts.isCallExpression(node) && node.arguments.length > 0 && ts.isStringLiteral(node.arguments[0])) {
      const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if (isImport || isRequire) checkSpecifier(node, node.arguments[0].text);
    }
    // import.meta (Vite-only values such as import.meta.env are undefined in the headless runner).
    if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) {
      out.push({ file, line: lineOf(node), rule: 'import.meta', detail: 'import.meta' });
    }
    // Wall clock and unseeded randomness.
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const member = `${node.expression.text}.${node.name.text}`;
      if (BANNED_MEMBERS.includes(member) && !declared.has(node.expression.text)) {
        out.push({ file, line: lineOf(node), rule: 'nondeterminism', detail: member });
      }
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Date') {
      out.push({ file, line: lineOf(node), rule: 'nondeterminism', detail: 'new Date' });
    }
    // Browser globals used as values.
    if (ts.isIdentifier(node) && BANNED_GLOBALS.includes(node.text) && isReference(node) && !declared.has(node.text)) {
      out.push({ file, line: lineOf(node), rule: 'global', detail: node.text });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  return out.filter((v) => !ALLOWLIST.some((a) => a.file === v.file && a.detail === v.detail));
}

/** All .ts files under the boundary roots, repo-relative with forward slashes. */
export function boundaryFiles(repoRoot: string): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.ts')) files.push(toPosix(relative(repoRoot, full)));
    }
  };
  for (const root of BOUNDARY_ROOTS) walk(resolve(repoRoot, root));
  return files.sort();
}

export function checkRepo(repoRoot: string): Violation[] {
  return boundaryFiles(repoRoot).flatMap((f) => findViolations(f, readFileSync(resolve(repoRoot, f), 'utf8'), repoRoot));
}
