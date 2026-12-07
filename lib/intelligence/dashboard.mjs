import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
const json = value => JSON.parse(JSON.stringify(value));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const canonical = value => { try { return fs.realpathSync(value); } catch { return path.resolve(value); } };
const inside = (root, candidate) => { const rel = path.relative(root, candidate); return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)); };
function resolvedPath(candidate) {
  let current = candidate;
  while (true) {
    try {
      const realParent = fs.realpathSync(current);
      const suffix = path.relative(current, candidate);
      return suffix ? path.resolve(realParent, suffix) : realParent;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(candidate);
      current = parent;
    }
  }
}
const MAX_REQUEST_BYTES = 1024 * 1024;

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function dashboardHtml(data = {}) {
  const summary = escapeHtml(JSON.stringify(data, null, 2).slice(0, 64 * 1024));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SCRIBE Studio</title></head><body><header><h1>SCRIBE Studio</h1><p>Your code tells the story. SCRIBE makes it readable.</p><nav aria-label="Primary"><a href="#overview">Overview</a> <a href="#documentation">Documentation</a> <a href="#intelligence">Intelligence</a> <a href="#evidence">Evidence and coverage</a> <a href="#settings">Settings</a></nav></header><main id="overview"><section aria-labelledby="health"><h2 id="health">Project health</h2><pre id="backend-data">${summary}</pre></section><section id="documentation" aria-labelledby="docs-heading"><h2 id="docs-heading">Documentation</h2></section><section id="intelligence" aria-labelledby="intelligence-heading"><h2 id="intelligence-heading">Intelligence</h2></section><section id="evidence" aria-labelledby="evidence-heading"><h2 id="evidence-heading">Evidence and coverage</h2></section><section id="settings" aria-labelledby="settings-heading"><h2 id="settings-heading">Settings</h2></section></main><script>(async()=>{const token=new URLSearchParams(location.hash.slice(1)).get('token');if(!token)return;const keys=['overview','documentation','intelligence','coverage','evidence','runs','quality','settings'];const data={};for(const key of keys){const response=await fetch('/api/'+key,{headers:{authorization:'Bearer '+token}});if(response.ok)Object.assign(data,await response.json())}document.getElementById('backend-data').textContent=JSON.stringify(data,null,2)})().catch(()=>{});</script></body></html>`;
}

function response(status, body, headers = {}) {
  return { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers }, body };
}
function authorized(request, token) {
  if (!token) return false;
  const header = request.headers?.authorization ?? '';
  return header === `Bearer ${token}` || request.headers?.['x-documenter-token'] === token;
}
function sameOrigin(request) {
  const origin = request.headers?.origin;
  if (!origin) return false;
  const host = request.headers?.host ?? '127.0.0.1';
  return origin === `http://${host}` || origin === `https://${host}` || origin === 'http://127.0.0.1' || origin === 'http://localhost';
}

export function createDashboardApp({ root = process.cwd(), allowedRoots = [root], token = null, lan = false, tls = null, data = {}, onSettings = null, onAction = null } = {}) {
  const roots = allowedRoots.map(canonical);
  if (lan && (!token || token.length < 16)) throw new Error('LAN dashboard requires an authentication token of at least 16 characters.');
  if (lan && (!tls || typeof tls.key !== 'string' || typeof tls.cert !== 'string')) throw new Error('LAN dashboard requires explicit TLS key and certificate paths.');
  const authorizePath = candidate => {
    if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) return false;
    const resolved = resolvedPath(candidate);
    return roots.some(rootPath => inside(rootPath, resolved));
  };
  const dataSource = () => typeof data === 'function' ? data() : data;
  const handle = async request => {
    const method = String(request.method ?? 'GET').toUpperCase();
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/' && method === 'GET') return response(200, dashboardHtml(lan ? {} : dataSource()), { 'content-type': 'text/html; charset=utf-8' });
    if (!url.pathname.startsWith('/api/')) return response(404, { error: 'not_found' });
    if (!authorized(request, token)) return response(401, { error: 'unauthorized' });
    if (!['GET', 'HEAD'].includes(method) && !sameOrigin(request)) return response(403, { error: 'csrf_or_origin_rejected' });
    if (method === 'GET' || method === 'HEAD') {
      const key = url.pathname.slice('/api/'.length);
      const current = dataSource();
      if (!Object.prototype.hasOwnProperty.call(current ?? {}, key)) return response(404, { error: 'unknown_view' });
      return response(200, { [key]: json(current[key]), dataSource: `backend:${key}` });
    }
    if (url.pathname === '/api/settings') {
      let body;
      try { body = typeof request.body === 'string' ? JSON.parse(request.body || '{}') : request.body ?? {}; } catch { return response(400, { error: 'invalid_json' }); }
      if (!isObject(body)) return response(400, { error: 'settings_object_required' });
      if (typeof onSettings !== 'function') return response(409, { error: 'settings_mutation_unavailable' });
      const updated = await onSettings(body);
      return response(200, { settings: json(updated), dataSource: 'backend:settings' });
    }
    const action = url.pathname.slice('/api/'.length);
    const actionRoutes = new Set(['doctor/repair-preview', 'updates/preview', 'updates/apply', 'restore/preview', 'restore/apply']);
    if (!actionRoutes.has(action)) return response(404, { error: 'mutation_not_found' });
    let body;
    try { body = typeof request.body === 'string' ? JSON.parse(request.body || '{}') : request.body ?? {}; } catch { return response(400, { error: 'invalid_json' }); }
    if (!isObject(body)) return response(400, { error: 'action_object_required' });
    if (typeof onAction !== 'function') return response(409, { error: 'action_unavailable' });
    const updated = await onAction(action, body);
    return response(200, { result: json(updated), dataSource: `backend:${action}` });
  };
  const start = ({ port = 0, host = lan ? '0.0.0.0' : '127.0.0.1' } = {}) => {
    const offLoopback = !['127.0.0.1', 'localhost', '::1'].includes(host);
    if (offLoopback && !lan) throw new Error('Non-loopback dashboard binding requires LAN TLS mode.');
    const serverFactory = lan ? https.createServer.bind(https, tls) : http.createServer.bind(http);
    const server = serverFactory(async (req, res) => {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > MAX_REQUEST_BYTES) {
          res.writeHead(413, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'request_too_large' }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      }
      const result = await handle({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(result.status, result.headers);
      res.end(result.headers['content-type']?.startsWith('text/html') ? result.body : JSON.stringify(result.body));
    });
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => resolve({ server, address: server.address() }));
    });
  };
  return { handle, start, authorizePath, roots: [...roots], lan, root: canonical(root) };
}
