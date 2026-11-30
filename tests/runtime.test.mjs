import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runDioOperation } from '../lib/intelligence/runtime.mjs';
import { runOperation } from '../lib/engine.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-dio-runtime-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'app.js'), 'export function start() { return true; }\n');
  return root;
}

test('DIO runtime exposes provider identity and snapshot', async () => {
  const result = await runDioOperation(fixture(), { operation: 'probe', provider: 'native' });
  assert.equal(result.ok, true);
  assert.equal(result.capabilities.providerId, 'native');
  assert.equal(typeof result.snapshot.sourceSnapshotId, 'string');
  assert.equal(result.identity.canonicalRoot.length > 0, true);
});

test('DIO runtime query preserves explicit unsupported status', async () => {
  const result = await runDioOperation(fixture(), { operation: 'query', provider: 'native', query: { operation: 'callers', args: { symbol: 'start' }, maxResults: 10, deadlineMs: 1000 } });
  assert.equal(result.status, 'UNSUPPORTED');
});

test('engine exposes DIO intelligence through the existing operation boundary', async () => {
  const result = await runOperation('intelligence', { root: fixture(), input: { operation: 'probe', provider: 'native' } });
  assert.equal(result.ok, true);
  assert.equal(result.capabilities.providerId, 'native');
});
