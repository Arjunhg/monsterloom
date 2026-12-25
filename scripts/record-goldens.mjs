// Records the MLEE parity baseline by running tests/mlee/record through Vitest.
// Usage: npm run goldens:record            (writes the active set, see tests/mlee/helpers/scripted.ts)
//        npm run goldens:record -- p1      (writes tests/fixtures/mlee/golden/p1)
import { spawnSync } from 'node:child_process';

const set = process.argv[2];
const env = { ...process.env, MLEE_RECORD_GOLDENS: '1' };
if (set) env.MLEE_GOLDEN_SET = set;

const result = spawnSync('npx', ['vitest', '--run', 'tests/mlee/record'], {
  stdio: 'inherit',
  env,
  shell: process.platform === 'win32',
});
process.exit(result.status ?? 1);
