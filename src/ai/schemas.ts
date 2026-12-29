/**
 * Every schema bundle written to `schemas/` (living-ecosystem-engine task 2.1).
 * `npm run schema:gen` writes them; a test fails if a committed file differs
 * from what these descriptors generate. Later tasks add telemetry (6.1),
 * bridge (10.1), world (17.1) and profile (24.1) bundles here.
 */
import { ARTIFACT_SCHEMA } from './registry/artifactSchema';
import type { SchemaBundle } from './schemaGen';

export const SCHEMA_BUNDLES: readonly SchemaBundle[] = [ARTIFACT_SCHEMA];

export const SCHEMA_DIR = 'schemas';
