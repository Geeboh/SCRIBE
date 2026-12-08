import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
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

function spawnNode(script, env) {
  return spawn(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
}
function childResult(child) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', value => { stdout += value; });
    child.stderr.setEncoding('utf8').on('data', value => { stderr += value; });
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}
function waitForFile(file, child) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 5000;
    const check = () => {
      if (fs.existsSync(file)) return resolve();
      if (child.exitCode !== null) return reject(new Error(`Child exited before creating ${file}`));
      if (Date.now() >= deadline) return reject(new Error(`Timed out waiting for ${file}`));
      setTimeout(check, 10);
    };
    check();
  });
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

test('migration blocks canonical writers until the legacy writer releases its lock', async t => {
  const root = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  write(root, '.documenter/config.json', config());
  const ready = path.join(root, 'migration-ready');
  const release = path.join(root, 'migration-release');
  const engine = JSON.stringify(new URL('../lib/engine.mjs', import.meta.url).href);
  const migrator = spawnNode(`
    import fs from 'node:fs';
    import { runOperation } from ${engine};
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      const result = rename(from, to);
      if (String(from).endsWith('.scribe.migration') && String(to).endsWith('.scribe')) {
        fs.writeFileSync(process.env.READY, '1');
        while (!fs.existsSync(process.env.RELEASE)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
      return result;
    };
    runOperation('scan', { root: process.env.ROOT });
  `, { ROOT: root, READY: ready, RELEASE: release });
  try {
    await waitForFile(ready, migrator);
    const contender = spawnNode(`
      import { runOperation } from ${engine};
      try {
        const result = runOperation('scan', { root: process.env.ROOT });
        process.stdout.write(JSON.stringify({ ok: result.ok }));
      } catch (error) {
        process.stdout.write(JSON.stringify({ error: error.message }));
      }
    `, { ROOT: root });
    const result = await childResult(contender);
    assert.equal(result.code, 0, result.stderr);
    const blocked = JSON.parse(result.stdout);
    assert.equal(typeof blocked.error, 'string', result.stdout);
    assert.match(blocked.error, /State write lock exists at \.documenter\/write\.lock/);
    assert.equal(fs.existsSync(path.join(root, '.scribe/write.lock')), false);
    assert.equal(fs.existsSync(path.join(root, '.documenter/write.lock')), true);
  } finally {
    fs.writeFileSync(release, '1');
    const result = await childResult(migrator);
    assert.equal(result.code, 0, result.stderr);
  }
  assert.equal(fs.existsSync(path.join(root, '.scribe/inventory.json')), true);
  assert.equal(runOperation('scan', { root }).ok, true);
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
