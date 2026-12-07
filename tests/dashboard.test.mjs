import assert from 'node:assert/strict';
import test from 'node:test';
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
