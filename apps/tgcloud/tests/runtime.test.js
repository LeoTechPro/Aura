import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

test('real runtime handler imports the mocked Telegram SDK and consumes Message payloads', () => {
  const loader = fileURLToPath(new URL('./fixtures/mock-loader.js', import.meta.url));
  const fixture = fileURLToPath(new URL('./fixtures/runtime-contract.js', import.meta.url));
  const result = spawnSync(process.execPath, ['--experimental-loader', loader, fixture], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});
