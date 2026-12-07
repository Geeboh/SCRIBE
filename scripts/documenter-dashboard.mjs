#!/usr/bin/env node
import crypto from 'node:crypto';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createDashboardApp } from '../lib/intelligence/dashboard.mjs';
import { runDioOperation } from '../lib/intelligence/runtime.mjs';
import { loadLedger, summarizeCoverage } from '../lib/intelligence/ledger.mjs';
import { resolveSettings } from '../lib/intelligence/settings.mjs';
import { statePath } from '../lib/state.mjs';
const args = process.argv.slice(2);
const value = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const root = path.resolve(value('--root') ?? process.cwd());
const lan = args.includes('--lan');
const port = Number(value('--port') ?? 0);
const token = value('--token') ?? process.env.SCRIBE_TOKEN ?? process.env.DOCUMENTER_TOKEN ?? crypto.randomBytes(24).toString('hex');
const tls = lan ? { key: fs.readFileSync(path.resolve(value('--key')), 'utf8'), cert: fs.readFileSync(path.resolve(value('--cert')), 'utf8') } : null;
const probe = await runDioOperation(root, { operation: 'probe', provider: 'native' });
const stateDirectory = statePath(root, { mutate: false });
const stateRelative = path.relative(root, stateDirectory).split(path.sep).join('/') || '.scribe';
const ledgerPath = path.join(stateDirectory, 'dio-ledger.json');
let coverage = { status: 'NOT_AVAILABLE', reason: 'No DIO ledger has been recorded for this project.' };
if (fs.existsSync(ledgerPath)) {
  try { coverage = summarizeCoverage(loadLedger(ledgerPath)); } catch (error) { coverage = { status: 'ERROR', reason: error.message }; }
}
const settings = resolveSettings({ statePath: path.join(stateDirectory, 'settings.json') });
const runs = [];
const runsPath = path.join(stateDirectory, 'runs');
if (fs.existsSync(runsPath)) for (const runId of fs.readdirSync(runsPath).sort()) {
  const manifest = path.join(runsPath, runId, 'manifest.json');
  if (!fs.existsSync(manifest)) continue;
  try { runs.push(JSON.parse(fs.readFileSync(manifest, 'utf8'))); } catch { runs.push({ runId, status: 'UNREADABLE' }); }
}
const qualityReceipts = runs.flatMap(run => run.validationReceiptId ? [run.validationReceiptId] : []);
const app = createDashboardApp({ root, token, lan, tls, data: {
  overview: { provider: probe.capabilities.providerId, snapshot: probe.snapshot.sourceSnapshotId, coverage },
  intelligence: { capabilities: probe.capabilities, identity: probe.identity, snapshot: probe.snapshot },
  coverage,
  documentation: { source: 'SCRIBE v2 run manifests and set state', status: 'OBSERVED' },
  evidence: { claims: coverage.totalClaims ?? null, unknowns: coverage.unknowns ?? null, source: 'SCRIBE-owned DIO ledger' },
  runs: { items: runs, source: `${stateRelative}/runs manifests` },
  quality: { status: qualityReceipts.length ? 'OBSERVED' : 'NOT_AVAILABLE', receipts: qualityReceipts, source: `${stateRelative}/runs validation receipts` },
  settings,
} });
const { server, address } = await app.start({ port, host: lan ? '0.0.0.0' : '127.0.0.1' });
const host = typeof address === 'object' && address ? address.address : lan ? '0.0.0.0' : '127.0.0.1';
const actualPort = typeof address === 'object' && address ? address.port : port;
const lanAddress = lan ? Object.values(os.networkInterfaces()).flat().find(item => item && !item.internal && (item.family === 'IPv4' || item.family === 4))?.address ?? os.hostname() : host;
process.stdout.write(`SCRIBE Studio listening on ${lan ? 'https' : 'http'}://${host}:${actualPort}/\nOpen: ${lan ? 'https' : 'http'}://${lan ? lanAddress : host}:${actualPort}/#token=${encodeURIComponent(token)}\nToken: ${token}\n`);
const stop = () => server.close(() => process.exit(0));
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
