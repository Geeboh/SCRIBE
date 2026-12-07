import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import {
  buildRepositoryIdentity,
  buildRunSnapshot,
  createCodeIntelligenceProvider,
} from '../lib/intelligence/provider.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-intelligence-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'app.js'), 'export function authenticate(token) { return token; }\n');
  fs.writeFileSync(path.join(root, 'README.md'), '# Example\n');
  return root;
}

test('repository identity and snapshot include canonical root and relevant untracked source', () => {
  const root = fixture();
  const identity = buildRepositoryIdentity(root);
  const snapshot = buildRunSnapshot(root, { identity });
  assert.equal(identity.canonicalRoot, fs.realpathSync(root));
  assert.equal(identity.repoId.length, 64);
  assert.equal(snapshot.paths.some(entry => entry.relativePath === 'src/app.js'), true);
  assert.equal(snapshot.selectedPaths.length, snapshot.paths.length);
  assert.equal(snapshot.sourceSnapshotId.length, 64);
});
test('intelligence snapshots exclude source symlinks', t => {
  const root = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.symlinkSync('app.js', path.join(root, 'src', 'link.js'));
  const snapshot = buildRunSnapshot(root);
  assert.equal(snapshot.paths.some(entry => entry.relativePath === 'src/link.js'), false);
  assert.equal(snapshot.untrackedIncluded.includes('src/link.js'), false);
});
test('intelligence dirty metadata keeps tracked deletions', t => {
  const root = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  spawnSync('git', ['-C', root, 'init', '-q']);
  spawnSync('git', ['-C', root, 'config', 'user.email', 'test@example.invalid']);
  spawnSync('git', ['-C', root, 'config', 'user.name', 'test']);
  spawnSync('git', ['-C', root, 'add', '.']);
  spawnSync('git', ['-C', root, 'commit', '-qm', 'fixture']);
  fs.rmSync(path.join(root, 'src', 'app.js'));
  const identity = buildRepositoryIdentity(root);
  assert.equal(identity.dirtyTracked, true);
  assert.deepEqual(identity.relevantUntracked, []);
});

test('native provider returns source-traceable verified symbol evidence', async () => {
  const root = fixture();
  const provider = createCodeIntelligenceProvider({ root, useTersio: false });
  const capabilities = await provider.probe();
  assert.equal(capabilities.providerId, 'native');
  assert.equal(capabilities.readOnly, true);
  const result = await provider.query({ operation: 'symbolSearch', args: { query: 'authenticate' }, maxResults: 10, deadlineMs: 1000 });
  assert.equal(result.status, 'OK');
  assert.equal(result.trust, 'VERIFIED_SNAPSHOT');
  assert.equal(result.result[0].name, 'authenticate');
  assert.equal(result.sourceReferences[0].relativePath, 'src/app.js');
});

test('unsupported native graph operation is explicit, not empty', async () => {
  const provider = createCodeIntelligenceProvider({ root: fixture(), useTersio: false });
  const result = await provider.query({ operation: 'callers', args: { symbol: 'authenticate' }, maxResults: 10, deadlineMs: 1000 });
  assert.equal(result.status, 'UNSUPPORTED');
  assert.equal(result.result, undefined);
});

test('wrong repository identity is rejected before query', async () => {
  const root = fixture();
  const other = fixture();
  const provider = createCodeIntelligenceProvider({ root, useTersio: false });
  const repo = buildRepositoryIdentity(other);
  const result = await provider.query({ repo, operation: 'symbolSearch', args: { query: 'authenticate' }, maxResults: 10, deadlineMs: 1000 });
  assert.equal(result.status, 'WRONG_PROJECT');
  assert.equal(result.trust, 'UNUSABLE');
});

test('snapshot changes when relevant untracked source appears', () => {
  const root = fixture();
  const before = buildRunSnapshot(root);
  fs.writeFileSync(path.join(root, 'src', 'new.js'), 'export const added = true;\n');
  const after = buildRunSnapshot(root);
  assert.notEqual(before.sourceSnapshotId, after.sourceSnapshotId);
  assert.equal(after.paths.some(entry => entry.relativePath === 'src/new.js'), true);
});
