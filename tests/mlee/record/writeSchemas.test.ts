/**
 * Writes `schemas/*.json` from the descriptors (living-ecosystem-engine task 2.1).
 * Skipped in normal test runs; run it with `npm run schema:gen`, which sets
 * MLEE_WRITE_SCHEMAS=1. The schema test fails until the files are regenerated.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { renderSchemaFile, checkBundleRefs } from '../../../src/ai/schemaGen';
import { SCHEMA_BUNDLES, SCHEMA_DIR } from '../../../src/ai/schemas';

it.skipIf(process.env.MLEE_WRITE_SCHEMAS !== '1')('writes schemas/*.json', () => {
  mkdirSync(SCHEMA_DIR, { recursive: true });
  for (const bundle of SCHEMA_BUNDLES) {
    expect(checkBundleRefs(bundle)).toEqual([]);
    writeFileSync(join(SCHEMA_DIR, bundle.file), renderSchemaFile(bundle), 'utf8');
  }
});
