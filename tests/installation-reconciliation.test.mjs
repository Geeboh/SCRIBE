import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanupInstallations, discoverInstallations } from '../lib/installation.mjs';

function install(home, version, { marker = true } = {}) {
  const directory = path.join(home, '.local', 'share', version === '2.1.3' ? 'omp-documenter' : `omp-documenter-${version}`);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'omp-documenter', version }));
  if (marker) fs.writeFileSync(path.join(directory, '.omp-documenter-install.json'), JSON.stringify({ schemaVersion: 1, package: 'omp-documenter', version, managedBy: 'omp-documenter-installer' }));
  return directory;
}

test('installation discovery separates active, owned duplicates, and unknown paths', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'scribe-install-'));
  try {
    const stable = install(home, '2.1.3');
    const duplicate = install(home, '2.1.1');
    const unknown = install(home, '2.1.0', { marker: false });
    const result = discoverInstallations({ home });
    assert.equal(result.active.path, stable);
    assert.deepEqual(result.duplicates.map(entry => entry.path), [duplicate]);
    assert.ok(result.unknown.some(entry => entry.path === unknown));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
test('current versioned installations are discovered as active', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'scribe-current-install-'));
  try {
    const current = install(home, '2.1.5');
    const result = discoverInstallations({ home });
    assert.equal(result.active.path, current);
    assert.equal(result.active.version, '2.1.5');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('cleanup dry-run preserves files and apply removes only verified duplicates', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'scribe-cleanup-'));
  try {
    install(home, '2.1.3');
    const duplicate = install(home, '2.1.1');
    const unknown = install(home, '2.1.0', { marker: false });
    const preview = cleanupInstallations({ home, dryRun: true });
    assert.equal(preview.dryRun, true);
    assert.equal(fs.existsSync(duplicate), true);
    const applied = cleanupInstallations({ home, dryRun: false });
    assert.deepEqual(applied.removed, [duplicate]);
    assert.equal(fs.existsSync(duplicate), false);
    assert.equal(fs.existsSync(unknown), true);
    assert.equal(fs.existsSync(path.join(home, '.local', 'share', 'omp-documenter', '.scribe-install-receipt.json')), true);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
