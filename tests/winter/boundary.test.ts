import { expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import ts from 'typescript';

it('closes the winter core import graph over pure rules and the shared seeded generator', () => {
  const core = resolve('src/winter/core');
  const shared = resolve('src/sim/rng/SeededRNG.ts');
  const visited = new Set<string>();
  function visit(file: string) {
    if (visited.has(file)) return;
    visited.add(file);
    const source = readFileSync(file, 'utf8');
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const walk = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const spec = node.moduleSpecifier;
        if (spec && ts.isStringLiteral(spec)) {
          const target = resolve(dirname(file), spec.text + '.ts');
          const allowed = !relative(core, target).startsWith('..') ||
            target === resolve('src/winter/data/catalog.ts') || target === shared;
          expect(allowed && spec.text.startsWith('.'), file + ' imports ' + spec.text).toBe(true);
          visit(target);
        }
      }
      // The existing RNG module also exports newSeed, which winter never imports.
      if (file !== shared && ts.isIdentifier(node) &&
          /^(newSeed|window|document|fetch|Date|performance|random|crypto|require|globalThis|XMLHttpRequest|setTimeout|setInterval)$/.test(node.text)) {
        throw new Error(file + ' uses ' + node.text);
      }
      if (node.kind === ts.SyntaxKind.ImportKeyword || ts.isMetaProperty(node)) throw new Error('Dynamic dependency in ' + file);
      ts.forEachChild(node, walk);
    };
    walk(ast);
  }
  for (const name of readdirSync(core)) if (name.endsWith('.ts')) visit(resolve(core, name));
  expect(visited.has(shared)).toBe(true);
});
