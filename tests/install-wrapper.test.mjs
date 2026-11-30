import test from 'node:test';
import assert from 'node:assert/strict';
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
