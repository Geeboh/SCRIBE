import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const wrapper = path.join(root, 'scripts', 'omp-documenter-host.mjs');

test('host wrapper disables auto-loaded plugins without changing them', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-host-wrapper-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const fake = path.join(temp, 'omp');
  const argsFile = path.join(temp, 'args');
  fs.writeFileSync(fake, '#!/bin/sh\nprintf "%s\\n" "$@" > "$DOCUMENTER_ARGS"\n');
  fs.chmodSync(fake, 0o755);
  const result = spawnSync(process.execPath, [wrapper, '--print', 'status'], { env: { ...process.env, DOCUMENTER_OMP_COMMAND: fake, DOCUMENTER_ARGS: argsFile }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const args = fs.readFileSync(argsFile, 'utf8').trim().split('\n');
  assert.deepEqual(args.slice(0, 2), ['--no-extensions', '--extension']);
  assert.equal(path.resolve(args[2]), path.join(root, 'src', 'index.js'));
  assert.deepEqual(args.slice(3), ['--print', 'status']);
});

function makeFakeHost(temp) {
  const fake = path.join(temp, 'omp');
  fs.writeFileSync(fake, '#!/bin/sh\nif [ "$1" = "--version" ]; then printf "%s\\n" "${FAKE_OMP_VERSION-omp 19.2.1}"; else printf "%s\\n" "$@" > "$DOCUMENTER_ARGS"; printf "%s\\n" "$FAKE_OMP_OUTPUT"; fi\n');
  fs.chmodSync(fake, 0o755);
  return fake;
}

function runMatrix(fake, temp, response, extension, requireHost = true) {
  const argsFile = path.join(temp, 'args');
  const args = [path.join(root, 'scripts', 'omp-host-matrix.mjs'), '--command', fake, '--extension', extension];
  if (requireHost) args.push('--require-host');
  return {
    argsFile,
    result: spawnSync(process.execPath, args, {
      env: { ...process.env, DOCUMENTER_ARGS: argsFile, FAKE_OMP_OUTPUT: response, FAKE_OMP_VERSION: 'omp 19.2.1' },
      encoding: 'utf8',
    }),
  };
}

function reportEnvelope(content = 'status ok') {
  return JSON.stringify({ type: 'message_start', message: { role: 'custom', customType: 'documenter-report', content } });
}

test('host matrix accepts the OMP custom report envelope without shell interpretation', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-host-matrix-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const fake = makeFakeHost(temp);
  const extension = path.join(temp, 'extension ; touch marker');
  const { argsFile, result } = runMatrix(fake, temp, reportEnvelope(), extension);
  assert.equal(result.status, 0, result.stderr);
  const matrix = JSON.parse(result.stdout);
  assert.equal(matrix.status, 'passed');
  assert.equal(matrix.version.available, true);
  assert.equal(matrix.load.available, true);
  assert.deepEqual(fs.readFileSync(argsFile, 'utf8').trim().split('\n'), [
    '--no-extensions', '--extension', extension, '--no-session', '--mode', 'json', '--print', '/documenter status',
  ]);
  assert.equal(fs.existsSync(path.join(temp, 'marker')), false);
  assert.equal(matrix.load.legacy.available, true);
});

for (const [name, response] of [
  ['malformed JSON line', '{not-json'],
  ['wrong JSON shape', JSON.stringify({ type: 'message_start', message: { role: 'assistant', content: 'documenter-report' } })],
]) {
  test(`host matrix rejects ${name}`, t => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-host-matrix-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const { result } = runMatrix(makeFakeHost(temp), temp, response, path.join(temp, 'extension'));
    assert.equal(result.status, 2);
    assert.equal(JSON.parse(result.stdout).status, 'unavailable');
  });
}
test('host matrix rejects an empty version response', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-host-matrix-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const fake = makeFakeHost(temp);
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'omp-host-matrix.mjs'), '--command', fake, '--extension', path.join(temp, 'extension'), '--require-host'], {
    env: { ...process.env, DOCUMENTER_ARGS: path.join(temp, 'args'), FAKE_OMP_VERSION: '' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).status, 'unavailable');
});
test('host matrix rejects a version without digits', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-host-matrix-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const fake = makeFakeHost(temp);
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'omp-host-matrix.mjs'), '--command', fake, '--extension', path.join(temp, 'extension'), '--require-host'], {
    env: { ...process.env, DOCUMENTER_ARGS: path.join(temp, 'args'), FAKE_OMP_VERSION: 'omp/' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).status, 'unavailable');
});

test('host matrix returns exit 2 when required host is missing', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-host-matrix-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const { result } = runMatrix(path.join(temp, 'missing-omp'), temp, '', path.join(temp, 'extension'));
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).status, 'unavailable');
});
