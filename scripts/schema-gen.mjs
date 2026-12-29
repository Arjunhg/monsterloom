// Writes schemas/*.json from the TypeScript descriptors in src/ai/schemas.ts.
// Usage: npm run schema:gen
import { spawnSync } from 'node:child_process';

const result = spawnSync('npx', ['vitest', '--run', 'tests/mlee/record/writeSchemas.test.ts'], {
  stdio: 'inherit',
  env: { ...process.env, MLEE_WRITE_SCHEMAS: '1' },
  shell: process.platform === 'win32',
});
process.exit(result.status ?? 1);
