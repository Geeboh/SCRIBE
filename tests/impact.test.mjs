import assert from 'node:assert/strict';
import test from 'node:test';
import { buildImpactPlan, createContextPacket, createContentCache } from '../lib/intelligence/impact.mjs';

test('impact planner re-verifies claims for changed source and preserves unrelated pages', () => {
  const plan = buildImpactPlan({
    runId: 'run-1',
    baseSnapshotId: 'base',
    targetSnapshotId: 'target',
    changes: [{ path: 'src/auth.js', status: 'modified' }],
    claims: [
      { claimId: 'auth', docId: 'docs/auth.md', sectionAnchor: 'token', evidence: [{ relativePath: 'src/auth.js', fileSha256: 'a'.repeat(64) }] },
      { claimId: 'ops', docId: 'docs/ops.md', sectionAnchor: 'restart', evidence: [{ relativePath: 'src/ops.js', fileSha256: 'b'.repeat(64) }] },
    ],
    documents: [{ docId: 'docs/auth.md', manual: false }, { docId: 'docs/ops.md', manual: true }],
  });
  assert.equal(plan.decisions.find(item => item.claimIds?.includes('auth')).action, 'REVERIFY');
  assert.equal(plan.decisions.find(item => item.claimIds?.includes('ops')).action, 'NO_CHANGE');
});

test('unknown dependency widens scope and records reason', () => {
  const plan = buildImpactPlan({ runId: 'run-2', baseSnapshotId: 'a', targetSnapshotId: 'b', changes: [{ path: 'src/config.js', status: 'modified' }], claims: [], dependencies: { complete: false, unknowns: [{ code: 'dynamic-dependency' }] } });
  assert.equal(plan.fallbackScope, 'repository');
  assert.match(plan.decisions[0].reason, /incomplete|unknown/i);
});

test('context packets are bounded and cache keys include snapshot identity', () => {
  const packet = createContextPacket({ taskId: 'task', sourceSnapshotId: 'snap', maxBytes: 256, snippets: [{ path: 'src/a.js', text: 'x'.repeat(400), sha256: 'c'.repeat(64) }] });
  assert.equal(packet.truncated, true);
  assert.ok(packet.bytes <= 256);
  const cache = createContentCache();
  cache.set({ sourceSnapshotId: 'snap', providerId: 'native', query: { operation: 'symbolSearch' } }, { value: 1 });
  assert.deepEqual(cache.get({ sourceSnapshotId: 'snap', providerId: 'native', query: { operation: 'symbolSearch' } }), { value: 1 });
  assert.equal(cache.get({ sourceSnapshotId: 'other', providerId: 'native', query: { operation: 'symbolSearch' } }), undefined);
});
