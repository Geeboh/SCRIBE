import fs from 'node:fs';
import path from 'node:path';
import { createCodeIntelligenceProvider } from './provider.mjs';
import { buildImpactPlan } from './impact.mjs';
import { statePath } from '../state.mjs';
function withLedgerLock(root, operation) {
  const directory = statePath(root, { mutate: false, allowIncomplete: true });
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const target = path.join(directory, 'write.lock');
  let fd;
  try { fd = fs.openSync(target, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') {
      const conflict = new Error('State write lock exists. Another run may be active.');
      conflict.code = 'DOCUMENTER_STATE_LOCKED';
      throw conflict;
    }
    throw error;
  }
  try {
    statePath(root, { mutate: true, allowIncomplete: true });
    fs.writeFileSync(fd, `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), owner: 'dio-ledger' })}\n`);
    fs.closeSync(fd); fd = undefined;
    return operation();
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(target); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

async function runLedgerOperation(root, input, snapshotId) {
  const ledger = await import('./ledger.mjs');
  const operation = input.ledgerOperation ?? 'show';
  const execute = () => {
    let current = ledger.loadLedger(root, { root, sourceSnapshotId: snapshotId });
    if (operation === 'show') return { ledger: current, coverage: ledger.summarizeCoverage(current) };
    if (operation === 'claim') current = ledger.upsertClaim(current, input.claim);
    else if (operation === 'invalidate') current = ledger.invalidateClaims(current, { root, changedPaths: input.changedPaths ?? [], deletedPaths: input.deletedPaths ?? [] });
    else if (operation === 'unknown') current = ledger.recordUnknown(current, input.unknown);
    else throw new Error(`Unknown ledger operation: ${operation}`);
    const saved = ledger.saveLedger(current, root, { root, expectedVersion: input.expectedVersion ?? current.version, mutate: true });
    return { ledger: saved, coverage: ledger.summarizeCoverage(saved) };
  };
  return operation === 'show' ? execute() : withLedgerLock(root, execute);
}


function rootPath(root) {
  const value = fs.realpathSync(path.resolve(root));
  if (!fs.statSync(value).isDirectory()) throw new Error('root must identify a directory.');
  return value;
}
function scopedPath(root, candidate, name) {
  if (typeof candidate !== 'string' || !candidate.trim() || candidate.includes('\0')) throw new Error(`${name} must be a path.`);
  const absolute = path.isAbsolute(candidate) ? path.resolve(candidate) : path.resolve(root, candidate);
  let current = absolute;
  while (true) {
    try {
      const real = fs.realpathSync(current);
      const relative = path.relative(root, real);
      if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error(`${name} escapes the repository root.`);
      return absolute;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(current);
      if (parent === current) throw new Error(`${name} does not resolve within the repository root.`);
      current = parent;
    }
  }
}


export async function runDioOperation(root, input = {}) {
  const repository = rootPath(root);
  const operation = input.operation ?? 'probe';
  const provider = createCodeIntelligenceProvider({ root: repository, useTersio: false });
  if (operation === 'probe') {
    return { ok: true, operation, identity: provider.identity, snapshot: provider.snapshot, capabilities: await provider.probe() };
  }
  if (operation === 'query') {
    if (!input.query || typeof input.query !== 'object') throw new Error('query operation requires a query object.');
    return await provider.query({ ...input.query, repo: input.query.repo ?? provider.identity });
  }
  if (operation === 'plan') {
    return { ok: true, operation, plan: buildImpactPlan({
      runId: input.runId,
      baseSnapshotId: input.baseSnapshotId ?? input.snapshotId ?? provider.snapshot.sourceSnapshotId,
      targetSnapshotId: input.targetSnapshotId ?? provider.snapshot.sourceSnapshotId,
      changes: input.changes ?? [],
      claims: input.claims ?? [],
      documents: input.documents ?? [],
      dependencies: input.dependencies ?? null,
    }), provider: (await provider.probe()).providerId, snapshot: provider.snapshot.sourceSnapshotId };
  }
  if (operation === 'ledger') {
    return { ok: true, operation, ...(await runLedgerOperation(repository, input, provider.snapshot.sourceSnapshotId)) };
  }
  if (operation === 'coverage' || operation === 'qa') {
    const qa = await import('./qa.mjs');
    if (operation === 'coverage') return { ok: true, operation, coverage: qa.calculateCoverage(input) };
    return { ok: true, operation, quality: qa.validateDocumentation({ ...input, root: repository }, { root: repository }) };
  }
  if (operation === 'ingest') {
    const ingestion = await import('./ingestion.mjs');
    let source = input.source;
    if (typeof source === 'string') source = scopedPath(repository, source, 'ingestion source');
    else if (source && typeof source === 'object' && typeof source.path === 'string' && source.content === undefined) source = { ...source, path: scopedPath(repository, source.path, 'ingestion source') };
    return { ok: true, operation, ...ingestion.ingestReference(source, input.options) };
  }
  if (operation === 'diagnostics') {
    const diagnostics = await import('./diagnostics.mjs');
    const archivePath = scopedPath(repository, input.path, 'diagnostic archive');
    return { ok: true, operation, report: await diagnostics.analyzeDiagnosticZip(archivePath, input.options) };
  }
  if (operation === 'settings') {
    const settings = await import('./settings.mjs');
    return { ok: true, operation, settings: settings.resolveSettings({ ...input, statePath: path.join(statePath(repository, { mutate: false }), 'settings.json') }) };
  }
  throw new Error(`Unknown DIO operation: ${operation}`);
}
