import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(new URL('../', import.meta.url).pathname);
const install = path.join(root, 'distribution', 'omp-documenter-install.sh');
const uninstall = path.join(root, 'distribution', 'omp-documenter-uninstall.sh');

test('user installer wrappers parse and explain safe lifecycle options', () => {
  for (const file of [install, uninstall]) {
    const syntax = spawnSync('bash', ['-n', file], { encoding: 'utf8' });
    assert.equal(syntax.status, 0, syntax.stderr);
    const help = spawnSync('bash', [file, '--help'], { encoding: 'utf8' });
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /Usage:/);
  }
  const installHelp = spawnSync('bash', [install, '--help'], { encoding: 'utf8' });
  assert.match(installHelp.stdout, /--update/);
  assert.match(installHelp.stdout, /--fresh/);
});
test('default uninstall reports an absent installation without throwing', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'scribe-uninstall-wrapper-'));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  const omp = path.join(bin, 'omp');
  fs.writeFileSync(omp, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  try {
    const result = spawnSync('bash', [uninstall], {
      encoding: 'utf8',
      env: { ...process.env, HOME: home, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Not installed/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
