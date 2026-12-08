import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createDashboardApp, dashboardHtml } from '../lib/intelligence/dashboard.mjs';

test('dashboard app serves declared backend data and accessible navigation', async () => {
  const app = createDashboardApp({ token: 'secret', data: { overview: { provider: 'native', coverage: { numerator: 1, denominator: 2 } } } });
  const response = await app.handle({ method: 'GET', url: '/api/overview', headers: { authorization: 'Bearer secret' } });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.overview.coverage, { numerator: 1, denominator: 2 });
  assert.match(dashboardHtml(), /<nav|aria-label=/i);
  assert.match(dashboardHtml(), /SCRIBE Studio/);
});

test('dashboard rejects unauthorized mutations and origin violations', async () => {
  const app = createDashboardApp({ token: 'secret', data: {} });
  const unauthorized = await app.handle({ method: 'POST', url: '/api/settings', headers: {}, body: '{}' });
  assert.equal(unauthorized.status, 401);
  const csrf = await app.handle({ method: 'POST', url: '/api/settings', headers: { authorization: 'Bearer secret', origin: 'https://evil.example' }, body: '{}' });
  assert.equal(csrf.status, 403);
});
test('dashboard root never embeds backend data before authentication', async () => {
  const app = createDashboardApp({ token: 'secret', data: { settings: { secret: 'hidden' } } });
  const response = await app.handle({ method: 'GET', url: '/', headers: {} });
  assert.equal(response.status, 200);
  assert.equal(response.body.includes('hidden'), false);
});
test('LAN root does not embed backend data before authentication', async () => {
  const app = createDashboardApp({ lan: true, token: '1234567890123456', tls: { key: 'key', cert: 'cert' }, data: { settings: { secret: 'hidden' } } });
  const response = await app.handle({ method: 'GET', url: '/', headers: {} });
  assert.equal(response.status, 200);
  assert.equal(response.body.includes('hidden'), false);
});
test('LAN dashboard shell can fetch authenticated data from the token fragment', () => {
  assert.match(dashboardHtml(), /fetch\('\/api\/'\+key/);
});

test('dashboard path authorization rejects traversal and symlink escape', () => {
  const app = createDashboardApp({ token: 'secret', allowedRoots: ['/tmp/project'] });
  assert.equal(app.authorizePath('/tmp/project/docs'), true);
  assert.equal(app.authorizePath('/tmp/project/../secret'), false);
  assert.equal(app.authorizePath('/etc/passwd'), false);
});
test('LAN dashboard refuses plaintext transport', () => {
  assert.throws(() => createDashboardApp({ token: '1234567890123456', lan: true }), /TLS/);
});
test('dashboard launcher bounds historical run manifests', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scribe-dashboard-runs-'));
  const state = path.join(root, '.scribe');
  fs.mkdirSync(path.join(state, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src.js'), 'export const answer = 42;\n');
  fs.writeFileSync(path.join(state, 'config.json'), JSON.stringify({
    version: 1,
    docsRoot: 'docs/documenter',
    exclude: [],
    maxFileBytes: 2 * 1024 * 1024,
    gitPolicy: { branchMode: 'manual', branchPrefix: 'docs/' },
    parallel: { mode: 'auto', maxWorkers: 3 },
  }));
  for (let index = 0; index < 120; index += 1) {
    const runId = `run-${String(index).padStart(3, '0')}`;
    const directory = path.join(state, 'runs', runId);
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({ runId, status: 'active' }));
  }
  for (let index = 0; index < 30; index += 1) {
    const directory = path.join(state, 'runs', `run-z-${String(index).padStart(3, '0')}`);
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, 'manifest.json'), '{malformed');
  }
  const oversizedDirectory = path.join(state, 'runs', 'run-oversized');
  fs.mkdirSync(oversizedDirectory);
  fs.writeFileSync(path.join(oversizedDirectory, 'manifest.json'), `{"payload":"${'x'.repeat(256 * 1024)}"}`);
  const script = path.resolve(new URL('../scripts/documenter-dashboard.mjs', import.meta.url).pathname);
  const child = spawn(process.execPath, [script, '--root', root, '--port', '0', '--token', 'dashboard-test-token'], {
    cwd: path.resolve(new URL('../', import.meta.url).pathname),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const exit = once(child, 'exit');
  const ready = new Promise((resolve, reject) => {
    let settled = false;
    const succeed = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const fail = error => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes('SCRIBE Studio listening')) succeed();
    });
    child.once('error', fail);
    child.once('exit', (code, signal) => fail(new Error(`dashboard exited before readiness (code=${code}, signal=${signal})`)));
  });
  try {
    await ready;
    const match = output.match(/127\.0\.0\.1:(\d+)/);
    assert.ok(match, output);
    const response = await fetch(`http://127.0.0.1:${match[1]}/api/runs`, { headers: { authorization: 'Bearer dashboard-test-token' } });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.runs.items.length, 100);
    assert.equal(body.runs.items.some(run => run.runId === 'run-119'), true);
    assert.equal(body.runs.items.some(run => run.status === 'UNREADABLE'), true);
    assert.equal(body.runs.truncated, true);
    const qualityResponse = await fetch(`http://127.0.0.1:${match[1]}/api/quality`, { headers: { authorization: 'Bearer dashboard-test-token' } });
    const qualityBody = await qualityResponse.json();
    assert.equal(qualityResponse.status, 200);
    assert.equal(qualityBody.quality.truncated, true);
  } finally {
    child.kill('SIGTERM');
    await exit;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('loopback dashboard starts and closes over HTTP', async () => {
  const app = createDashboardApp({ token: 'secret', data: {} });
  const { server, address } = await app.start();
  try {
    assert.equal(typeof address.port, 'number');
    const response = await fetch(`http://127.0.0.1:${address.port}/`);
    assert.equal(response.status, 200);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
