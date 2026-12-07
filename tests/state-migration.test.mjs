import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runOperation } from '../lib/engine.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scribe-state-'));
  fs.writeFileSync(path.join(root, 'app.js'), 'export const answer = 42;\n');
  return root;
}
function write(root, rel, value) {
  const target = path.join(root, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, value);
}
function config() {
  return JSON.stringify({ version: 1, docsRoot: 'docs/documenter', exclude: [], maxFileBytes: 2 * 1024 * 1024, gitPolicy: { branchMode: 'manual', branchPrefix: 'docs/' }, parallel: { mode: 'auto', maxWorkers: 3 } });
}

test('read-only status does not create state and mutation initializes .scribe', () => {
  const root = fixture();
  try {
    runOperation('status', { root });
    assert.equal(fs.existsSync(path.join(root, '.scribe')), false);
    assert.equal(fs.existsSync(path.join(root, '.documenter')), false);
    runOperation('scan', { root });
    assert.equal(fs.existsSync(path.join(root, '.scribe/config.json')), true);
    assert.equal(fs.existsSync(path.join(root, '.scribe/inventory.json')), true);
    assert.equal(fs.existsSync(path.join(root, '.documenter')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('doctor reports state status without creating state', () => {
  const root = fixture();
  try {
    const result = runOperation('doctor', { root });
    assert.equal(result.state.readTarget, '.scribe');
    assert.equal(result.state.schemaStatus, 'empty');
    assert.equal(fs.existsSync(path.join(root, '.scribe')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('valid legacy state migrates once and preserves source bytes', () => {
  const root = fixture();
  try {
    write(root, '.documenter/config.json', config());
    const before = fs.readFileSync(path.join(root, '.documenter/config.json'));
    runOperation('scan', { root });
    assert.deepEqual(fs.readFileSync(path.join(root, '.documenter/config.json')), before);
    assert.equal(fs.existsSync(path.join(root, '.scribe/inventory.json')), true);
    const receipt = JSON.parse(fs.readFileSync(path.join(root, '.scribe/migration-receipt.json'), 'utf8'));
    assert.equal(receipt.source, '.documenter');
    assert.equal(receipt.destination, '.scribe');
    assert.equal(receipt.phase, 'published');
    const migrationId = receipt.migrationId;
    runOperation('scan', { root });
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.scribe/migration-receipt.json'), 'utf8')).migrationId, migrationId);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('unproven dual state blocks mutation without overwriting either directory', () => {
  const root = fixture();
  try {
    write(root, '.scribe/config.json', config());
    write(root, '.documenter/config.json', config());
    assert.throws(() => runOperation('scan', { root }), /State conflict|both \.scribe and \.documenter/i);
    assert.equal(fs.existsSync(path.join(root, '.scribe/inventory.json')), false);
    assert.equal(fs.existsSync(path.join(root, '.documenter/inventory.json')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('unsupported legacy schema refuses mutation', () => {
  const root = fixture();
  try {
    write(root, '.documenter/config.json', JSON.stringify({ schemaVersion: 99 }));
    assert.throws(() => runOperation('scan', { root }), /Unsupported state schema|Unsupported documenter config version/i);
    assert.equal(fs.existsSync(path.join(root, '.scribe')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('unsafe legacy state path is rejected', () => {
  const root = fixture();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'scribe-state-outside-'));
  try {
    fs.symlinkSync(outside, path.join(root, '.documenter'));
    assert.throws(() => runOperation('scan', { root }), /symbolic-link/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('doctor previews state repair, backups, and legacy restore without mutation', () => {
  const root = fixture();
  try {
    write(root, '.documenter/config.json', config());
    const repair = runOperation('doctor', { root, input: { repairState: true, dryRun: true } });
    assert.equal(repair.ok, true);
    assert.equal(repair.recovery.plan.operation, 'repair-state');
    const backups = runOperation('doctor', { root, input: { backups: true } });
    assert.equal(backups.recovery.ok, true);
    assert.equal(backups.recovery.backups.legacy.exists, true);
    const restore = runOperation('doctor', { root, input: { restoreBackup: 'legacy', dryRun: true } });
    assert.equal(restore.recovery.ok, true);
    assert.equal(restore.recovery.plan.operation, 'restore-state-backup');
    assert.equal(fs.existsSync(path.join(root, '.scribe')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('doctor applies an unambiguous legacy migration repair', () => {
  const root = fixture();
  try {
    write(root, '.documenter/config.json', config());
    const result = runOperation('doctor', { root, input: { repairState: true } });
    assert.equal(result.ok, true);
    assert.equal(result.recovery.ok, true);
    assert.equal(fs.existsSync(path.join(root, '.scribe/migration-receipt.json')), true);
    assert.equal(fs.existsSync(path.join(root, '.documenter/config.json')), true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('canonical nested unsafe entries are diagnosed', () => {
  const root = fixture();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'scribe-canonical-outside-'));
  try {
    write(root, '.scribe/config.json', config());
    fs.symlinkSync(outside, path.join(root, '.scribe', 'unsafe'));
    const result = runOperation('doctor', { root });
    assert.equal(result.ok, false);
    assert.match(result.state.error, /symbolic-link/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
