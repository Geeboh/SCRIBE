import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createLedger,
  loadLedger,
  saveLedger,
  upsertClaim,
  invalidateClaims,
  recordUnknown,
  summarizeCoverage,
} from '../lib/intelligence/ledger.mjs';

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-ledger-'));
  fs.mkdirSync(path.join(root, '.documenter'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'app.js'), 'export const port = 8123;\n');
  fs.writeFileSync(path.join(root, 'config.json'), '{"port":8123}\n');
  return root;
}

function sourceClaim(root, overrides = {}) {
  const source = fs.readFileSync(path.join(root, 'src', 'app.js'));
  return {
    claimId: 'claim:port',
    docId: 'docs/configuration.md',
    sectionAnchor: 'port',
    claimText: 'The application defaults to port 8123.',
    status: 'VERIFIED',
    runId: 'run-1',
    sourceSnapshotId: 'snapshot-1',
    evidence: [{
      kind: 'SOURCE_DIRECT',
      sourceId: 'src/app.js:1',
      sourceSnapshotId: 'snapshot-1',
      relativePath: 'src/app.js',
      fileSha256: sha256(source),
      lineStart: 1,
      lineEnd: 1,
    }],
    ...overrides,
  };
}

test('source-linked claims retain repository refs and separate evidence classifications', () => {
  const root = fixture();
  let ledger = createLedger({ root, sourceSnapshotId: 'snapshot-1' });
  ledger = upsertClaim(ledger, sourceClaim(root));
  ledger = upsertClaim(ledger, {
    claimId: 'claim:imports',
    docId: 'docs/configuration.md',
    sectionAnchor: 'imports',
    claimText: 'The module imports the configuration.',
    status: 'VERIFIED',
    runId: 'run-1',
    sourceSnapshotId: 'snapshot-1',
    evidence: [{ kind: 'GRAPH_INFERRED', sourceId: 'graph:imports', sourceSnapshotId: 'snapshot-1', relativePath: 'src/app.js', fileSha256: sha256(fs.readFileSync(path.join(root, 'src/app.js'))) }],
  });
  assert.equal(ledger.claims[0].evidence[0].relativePath, 'src/app.js');
  assert.equal(ledger.claims[1].status, 'INFERRED');
  const summary = summarizeCoverage(ledger);
  assert.equal(summary.byClassification.SOURCE_DIRECT, 1);
  assert.equal(summary.byClassification.GRAPH_INFERRED, 1);
  assert.equal(summary.byStatus.VERIFIED, 1);
  assert.equal(summary.byStatus.INFERRED, 1);
});

test('hash changes and deletion invalidate linked claims as stale', () => {
  const root = fixture();
  let ledger = upsertClaim(createLedger({ root, sourceSnapshotId: 'snapshot-1' }), sourceClaim(root));
  fs.writeFileSync(path.join(root, 'src', 'app.js'), 'export const port = 9000;\n');
  ledger = invalidateClaims(ledger, { root });
  assert.equal(ledger.claims[0].status, 'STALE');
  assert.match(ledger.claims[0].invalidationReason, /changed/);
  fs.unlinkSync(path.join(root, 'src', 'app.js'));
  ledger = invalidateClaims(ledger, root);
  assert.equal(ledger.claims[0].status, 'STALE');
  assert.match(ledger.claims[0].invalidationReason, /deleted/);
});

test('unknowns remain explicit and coverage reports them', () => {
  let ledger = createLedger({ root: fixture(), sourceSnapshotId: 'snapshot-1' });
  ledger = recordUnknown(ledger, {
    unknownId: 'unknown:runtime',
    question: 'Which launcher supplies production settings?',
    impact: 'Runtime defaults remain unverified.',
    nextSteps: ['Inspect the deployment definition.'],
  });
  assert.equal(ledger.unknowns[0].classification, 'UNKNOWN');
  assert.equal(ledger.unknowns[0].status, 'OPEN');
  assert.equal(summarizeCoverage(ledger).openUnknowns, 1);
});

test('ledger survives restart through atomic persistence', () => {
  const root = fixture();
  const file = path.join(root, '.documenter', 'ledger.json');
  const initial = createLedger({ root, sourceSnapshotId: 'snapshot-1' });
  const next = upsertClaim(initial, sourceClaim(root));
  const saved = saveLedger(next, file, { expectedVersion: initial.version });
  const loaded = loadLedger(file);
  assert.equal(loaded.version, saved.version);
  assert.equal(loaded.claims[0].claimId, 'claim:port');
  assert.equal(loaded.repository.canonicalRoot, fs.realpathSync(root));
});

test('concurrent expected-version writes conflict', () => {
  const root = fixture();
  const file = path.join(root, '.documenter', 'ledger.json');
  const initial = createLedger({ root, sourceSnapshotId: 'snapshot-1' });
  saveLedger(initial, file, { expectedVersion: initial.version });
  const current = loadLedger(file);
  saveLedger(upsertClaim(current, sourceClaim(root)), file, { expectedVersion: current.version });
  assert.throws(() => saveLedger(upsertClaim(current, { ...sourceClaim(root), claimText: 'changed' }), file, { expectedVersion: current.version }), /version conflict/i);
});

test('atomic write failure leaves prior ledger intact', () => {
  const root = fixture();
  const file = path.join(root, '.documenter', 'ledger.json');
  const initial = createLedger({ root, sourceSnapshotId: 'snapshot-1' });
  const saved = saveLedger(initial, file, { expectedVersion: initial.version });
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => saveLedger(upsertClaim(saved, sourceClaim(root)), file, {
    expectedVersion: saved.version,
    fsImpl: { ...fs, renameSync() { throw new Error('injected atomic failure'); } },
  }), /injected atomic failure/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('legacy ledger loads into a separate unverified DIO migration without changing legacy bytes', () => {
  const root = fixture();
  const legacyPath = path.join(root, '.documenter', 'ledger.json');
  fs.writeFileSync(legacyPath, JSON.stringify({ version: 1, claims: [{ id: 'legacy:1', text: 'Old claim', status: 'supported', evidence: [{ path: 'src/app.js', sha256: sha256(fs.readFileSync(path.join(root, 'src', 'app.js'))) }], documents: ['docs/old.md'], recordedAt: 'legacy-run' }], unknowns: [] }));
  const before = fs.readFileSync(legacyPath, 'utf8');
  const migrated = loadLedger(root, { root });
  assert.equal(migrated.migration.status, 'preserved');
  assert.equal(migrated.claims[0].status, 'UNVERIFIED');
  assert.equal(fs.readFileSync(legacyPath, 'utf8'), before);
});
