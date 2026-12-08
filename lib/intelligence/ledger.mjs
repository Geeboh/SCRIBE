import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { statePath } from '../state.mjs';
export const LEDGER_SCHEMA_VERSION = 1;
export const CLAIM_STATUSES = Object.freeze([
  'VERIFIED',
  'INFERRED',
  'UNVERIFIED',
  'STALE',
  'CONTRADICTED',
  'EXEMPT',
]);
export const EVIDENCE_CLASSIFICATIONS = Object.freeze([
  'SOURCE_DIRECT',
  'CONFIG_DIRECT',
  'TEST_OBSERVED',
  'RUNTIME_OBSERVED',
  'GRAPH_INFERRED',
  'EXTERNAL_REFERENCE',
  'AUTHOR_ASSERTED',
  'UNKNOWN',
]);

const HASH = /^[a-f0-9]{64}$/;
const MAX_LEDGER_RECORDS = 10_000;
const MAX_LEDGER_BYTES = 32 * 1024 * 1024;
const STATUS_ALIASES = Object.freeze({
  supported: 'VERIFIED',
  inference: 'INFERRED',
  unknown: 'UNVERIFIED',
  conflict: 'CONTRADICTED',
  verified: 'VERIFIED',
  inferred: 'INFERRED',
  unverified: 'UNVERIFIED',
  stale: 'STALE',
  contradicted: 'CONTRADICTED',
  exempt: 'EXEMPT',
});
const UNKNOWN_STATUS_ALIASES = Object.freeze({ open: 'OPEN', resolved: 'RESOLVED', OPEN: 'OPEN', RESOLVED: 'RESOLVED' });
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = value => JSON.parse(JSON.stringify(value));
const now = () => new Date().toISOString();
const digest = value => crypto.createHash('sha256').update(value).digest('hex');

function required(value, name) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) throw new Error(`${name} must be a nonempty string.`);
  return value;
}

function hash(value, name) {
  if (typeof value !== 'string' || !HASH.test(value)) throw new Error(`${name} must be a lowercase SHA-256 hash.`);
  return value;
}

function relative(value, name = 'relativePath') {
  required(value, name);
  if (path.isAbsolute(value) || value.includes('\\') || value.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error(`${name} must be repository-relative.`);
  }
  return value;
}

function integer(value, name, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new Error(`${name} must be an integer at least ${minimum}.`);
  return value;
}

function list(value, name) {
  if (!Array.isArray(value)) throw new Error(`${name} must be an array.`);
  return value;
}

function status(value) {
  const normalized = typeof value === 'string' ? (STATUS_ALIASES[value] ?? STATUS_ALIASES[value.toLowerCase()] ?? value) : value;
  if (!CLAIM_STATUSES.includes(normalized)) throw new Error(`Unsupported claim status: ${value}`);
  return normalized;
}

function classification(value) {
  if (!EVIDENCE_CLASSIFICATIONS.includes(value)) throw new Error(`Unsupported evidence classification: ${value}`);
  return value;
}

function resolveRoot(root) {
  if (root === undefined || root === null) return null;
  required(root, 'root');
  const absolute = path.resolve(root);
  try { return fs.realpathSync(absolute); } catch { return absolute; }
}

function repositoryFor(options = {}, rootHint = null) {
  const supplied = isObject(options.repository) ? clone(options.repository) : {};
  const root = resolveRoot(options.root ?? rootHint ?? supplied.canonicalRoot);
  if (root) supplied.canonicalRoot = root;
  if (supplied.canonicalRoot !== undefined) required(supplied.canonicalRoot, 'repository.canonicalRoot');
  for (const key of ['repoId', 'worktreeId', 'headOid', 'sourceSnapshotId']) {
    if (supplied[key] !== undefined && supplied[key] !== null) required(supplied[key], `repository.${key}`);
  }
  if (options.repoId !== undefined) supplied.repoId = required(options.repoId, 'repoId');
  if (options.worktreeId !== undefined) supplied.worktreeId = required(options.worktreeId, 'worktreeId');
  if (options.headOid !== undefined) supplied.headOid = options.headOid === null ? null : required(options.headOid, 'headOid');
  if (options.sourceSnapshotId !== undefined) supplied.sourceSnapshotId = required(options.sourceSnapshotId, 'sourceSnapshotId');
  return supplied;
}

function normaliseEvidence(input, claimSnapshotId) {
  if (!isObject(input)) throw new Error('Evidence must be an object.');
  const kind = classification(input.kind ?? input.classification);
  const relativePath = input.relativePath ?? input.path;
  const fileSha256 = input.fileSha256 ?? input.sha256;
  const sourceSnapshotId = required(input.sourceSnapshotId ?? claimSnapshotId, 'evidence.sourceSnapshotId');
  const sourceId = required(input.sourceId ?? (relativePath ? `${relativePath}:${input.lineStart ?? input.startLine ?? ''}` : `${kind}:${sourceSnapshotId}`), 'evidence.sourceId');
  const result = { ...clone(input), kind, sourceId, sourceSnapshotId };
  delete result.classification;
  delete result.path;
  delete result.sha256;
  delete result.startLine;
  delete result.endLine;
  if (relativePath !== undefined) result.relativePath = relative(relativePath, 'evidence.relativePath');
  if (fileSha256 !== undefined) result.fileSha256 = hash(fileSha256, 'evidence.fileSha256');
  if (result.relativePath && result.fileSha256 === undefined) throw new Error('Source-linked evidence requires evidence.fileSha256.');
  const lineStart = input.lineStart ?? input.startLine;
  const lineEnd = input.lineEnd ?? input.endLine;
  if (lineStart !== undefined || lineEnd !== undefined) {
    integer(lineStart, 'evidence.lineStart', 0);
    integer(lineEnd, 'evidence.lineEnd', 0);
    if (lineEnd < lineStart || (lineStart === 0) !== (lineEnd === 0)) throw new Error('Evidence line range is invalid.');
    result.lineStart = lineStart;
    result.lineEnd = lineEnd;
  }
  if (result.testResult !== undefined && !['PASS', 'FAIL', 'NOT_RUN'].includes(result.testResult)) throw new Error('Unsupported evidence.testResult.');
  if (result.indexTrust !== undefined && !['VERIFIED_SNAPSHOT', 'DISCOVERY_ONLY', 'UNUSABLE'].includes(result.indexTrust)) throw new Error('Unsupported evidence.indexTrust.');
  return result;
}

function directEvidenceCurrent(ledger, evidence) {
  const root = ledger.repository?.canonicalRoot;
  if (!root) return false;
  return evidence.filter(item => ['SOURCE_DIRECT', 'CONFIG_DIRECT'].includes(item.kind)).every(item => {
    if (!item.relativePath || !item.fileSha256) return false;
    try {
      const file = path.resolve(root, ...item.relativePath.split('/'));
      const base = path.resolve(root);
      const stat = fs.lstatSync(file);
      const realFile = fs.realpathSync(file);
      const relation = path.relative(base, realFile);
      if (relation === '..' || relation.startsWith(`..${path.sep}`) || path.isAbsolute(relation)) return false;
      return digest(fs.readFileSync(file)) === item.fileSha256;
    } catch {
      return false;
    }
  });
}

function evidenceSupportsVerified(ledger, evidence) {
  if (!evidence.length || evidence.some(item => ['GRAPH_INFERRED', 'UNKNOWN', 'AUTHOR_ASSERTED'].includes(item.kind))) return false;
  if (evidence.some(item => ['SOURCE_DIRECT', 'CONFIG_DIRECT'].includes(item.kind)) && !directEvidenceCurrent(ledger, evidence)) return false;
  if (evidence.some(item => item.kind === 'TEST_OBSERVED' && item.testResult !== 'PASS')) return false;
  if (evidence.some(item => item.kind === 'RUNTIME_OBSERVED' && !item.observedAt && !item.observation)) return false;
  return true;
}

function normaliseClaim(input, ledger) {
  if (!isObject(input)) throw new Error('Claim must be an object.');
  const claimId = required(input.claimId ?? input.id, 'claimId');
  const docId = required(input.docId ?? input.document ?? input.documents?.[0] ?? 'unknown-document', 'docId');
  if (docId.includes('/') && !docId.includes('://')) relative(docId, 'docId');
  const claimText = required(input.claimText ?? input.text, 'claimText');
  const sourceSnapshotId = required(input.sourceSnapshotId ?? ledger.repository?.sourceSnapshotId ?? ledger.sourceSnapshotId, 'sourceSnapshotId');
  const evidence = list(input.evidence ?? [], 'claim.evidence').map(item => normaliseEvidence(item, sourceSnapshotId));
  let claimStatus = status(input.status ?? 'UNVERIFIED');
  const graphOnly = evidence.length > 0 && evidence.every(item => item.kind === 'GRAPH_INFERRED' || item.kind === 'UNKNOWN');
  if (claimStatus === 'VERIFIED' && (graphOnly || evidence.length === 0)) {
    claimStatus = graphOnly ? 'INFERRED' : 'UNVERIFIED';
  }
  if (claimStatus === 'VERIFIED' && !evidenceSupportsVerified(ledger, evidence)) claimStatus = 'UNVERIFIED';
  const result = {
    ...clone(input),
    claimId,
    docId,
    claimText,
    status: claimStatus,
    runId: required(input.runId ?? 'unknown-run', 'runId'),
    sourceSnapshotId,
    evidence,
    updatedUtc: input.updatedUtc ?? now(),
  };
  delete result.id;
  delete result.document;
  delete result.text;
  if (input.documents !== undefined) {
    result.documents = list(input.documents, 'claim.documents').map(item => relative(item, 'claim.document'));
  }
  if (claimStatus === 'INFERRED' && graphOnly && !result.uncertaintyReason) result.uncertaintyReason = 'Graph evidence is discovery-only and does not establish the claim by itself.';
  if (claimStatus === 'UNVERIFIED' && !result.uncertaintyReason && evidence.some(item => ['SOURCE_DIRECT', 'CONFIG_DIRECT'].includes(item.kind))) result.uncertaintyReason = 'Direct evidence does not match the current source bytes.';
  if (claimStatus === 'UNVERIFIED' && !result.uncertaintyReason && evidence.length === 0) result.uncertaintyReason = 'No reproducible evidence is linked to this claim.';
  return result;
}

function normaliseUnknown(input, ledger) {
  if (!isObject(input)) throw new Error('Unknown must be an object.');
  const unknownId = required(input.unknownId ?? input.id, 'unknownId');
  const question = required(input.question, 'unknown.question');
  const impact = required(input.impact ?? input.whyItMatters, 'unknown.impact');
  const nextSteps = input.nextSteps ?? input.resolutionSteps;
  const steps = Array.isArray(nextSteps) ? nextSteps.map(step => required(step, 'unknown.nextSteps entry')) : [required(nextSteps, 'unknown.nextSteps')];
  if (!steps.length) throw new Error('unknown.nextSteps must contain at least one step.');
  const unknownStatus = UNKNOWN_STATUS_ALIASES[input.status ?? 'OPEN'];
  if (!unknownStatus) throw new Error(`Unsupported unknown status: ${input.status}`);
  const result = {
    ...clone(input),
    unknownId,
    classification: 'UNKNOWN',
    question,
    impact,
    nextSteps: steps,
    status: unknownStatus,
    sourceSnapshotId: input.sourceSnapshotId ?? ledger.repository?.sourceSnapshotId ?? ledger.sourceSnapshotId ?? null,
    updatedUtc: input.updatedUtc ?? now(),
  };
  delete result.id;
  delete result.whyItMatters;
  delete result.resolutionSteps;
  if (result.sourceSnapshotId !== null) required(result.sourceSnapshotId, 'unknown.sourceSnapshotId');
  if (result.evidence !== undefined) result.evidence = list(result.evidence, 'unknown.evidence').map(item => normaliseEvidence(item, result.sourceSnapshotId ?? 'unknown-snapshot'));
  if (unknownStatus === 'RESOLVED') required(result.resolution ?? result.resolutionText, 'unknown.resolution');
  return result;
}

function legacyEvidence(value, claimId, snapshotId) {
  if (Array.isArray(value)) return value.map(item => ({ ...item, kind: item.kind ?? item.classification ?? 'UNKNOWN', sourceSnapshotId: item.sourceSnapshotId ?? snapshotId }));
  if (typeof value === 'string' && value.trim()) return [{ kind: 'UNKNOWN', sourceId: `legacy:${claimId}`, sourceSnapshotId: snapshotId, detail: value.slice(0, 1024) }];
  return [];
}

function normaliseLedger(input, rootHint = null) {
  if (!isObject(input)) throw new Error('Ledger must be an object.');
  const legacy = input.schemaVersion === undefined && input.version === 1;
  if (!legacy && input.schemaVersion !== LEDGER_SCHEMA_VERSION) throw new Error(`Unsupported ledger schema version: ${input.schemaVersion}`);
  const snapshotId = input.sourceSnapshotId ?? (legacy ? 'legacy-unverified' : undefined);
  const result = {
    ...clone(input),
    schemaVersion: LEDGER_SCHEMA_VERSION,
    version: input.version ?? input.revision ?? 0,
    repository: repositoryFor({ ...input, ...(snapshotId ? { sourceSnapshotId: snapshotId } : {}) }, rootHint),
    sourceSnapshotId: snapshotId ?? input.sourceSnapshotId ?? null,
    claims: list(input.claims ?? [], 'ledger.claims'),
    unknowns: list(input.unknowns ?? [], 'ledger.unknowns'),
    updatedUtc: input.updatedUtc ?? null,
    ...(legacy ? { migration: { fromVersion: 1, source: '.documenter/ledger.json', status: 'preserved', migratedUtc: now() } } : {}),
  };
  integer(result.version, 'ledger.version', 0);
  result.claims = result.claims.map(claim => legacy
    ? normaliseClaim({ ...claim, claimId: claim.id, docId: claim.documents?.[0] ?? 'unknown-document', claimText: claim.text, status: 'UNVERIFIED', runId: claim.recordedAt ?? 'legacy-run', sourceSnapshotId: snapshotId, evidence: legacyEvidence(claim.evidence, claim.id, snapshotId), uncertaintyReason: 'Migrated legacy claim is unverified until its source evidence is rechecked.' }, result)
    : normaliseClaim(claim, result));
  result.unknowns = result.unknowns.map(unknown => normaliseUnknown(unknown, result));
  if (result.claims.length + result.unknowns.length > MAX_LEDGER_RECORDS) throw new Error(`Ledger exceeds ${MAX_LEDGER_RECORDS}-record limit.`);
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > MAX_LEDGER_BYTES) throw new Error(`Ledger exceeds ${MAX_LEDGER_BYTES}-byte limit.`);
  const claimIds = new Set();
  for (const claim of result.claims) {
    if (claimIds.has(claim.claimId)) throw new Error(`Duplicate ledger claim: ${claim.claimId}`);
    claimIds.add(claim.claimId);
  }
  const unknownIds = new Set();
  for (const unknown of result.unknowns) {
    if (unknownIds.has(unknown.unknownId)) throw new Error(`Duplicate ledger unknown: ${unknown.unknownId}`);
    unknownIds.add(unknown.unknownId);
  }
  return result;
}

function isLedger(value) {
  return isObject(value) && (Array.isArray(value.claims) || value.schemaVersion !== undefined || value.repository !== undefined);
}

function targetPath(target, ledger = null, options = {}) {
  const value = target ?? options.path ?? options.file;
  const fallbackRoot = options.root ?? ledger?.repository?.canonicalRoot;
  if (value === undefined || value === null) {
    const root = resolveRoot(fallbackRoot);
    if (!root) throw new Error('Ledger path or repository root is required.');
    try { return path.join(statePath(root, { mutate: options.mutate === true, allowIncomplete: options.mutate === true }), 'dio-ledger.json'); } catch (error) {
      if (options.mutate) throw error;
      const legacy = [path.join(root, '.documenter', 'dio-ledger.json'), path.join(root, '.documenter', 'ledger.json')].find(candidate => fs.existsSync(candidate));
      if (legacy) return legacy;
      throw error;
    }
  }
  required(value, 'ledger path');
  const absolute = path.resolve(value);
  let info;
  try { info = fs.lstatSync(absolute); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (info?.isDirectory()) {
    try { return path.join(statePath(absolute, { mutate: options.mutate === true, allowIncomplete: options.mutate === true }), 'dio-ledger.json'); } catch (error) {
      if (options.mutate) throw error;
      const legacy = [path.join(absolute, '.documenter', 'dio-ledger.json'), path.join(absolute, '.documenter', 'ledger.json')].find(candidate => fs.existsSync(candidate));
      if (legacy) return legacy;
      throw error;
    }
  }
  if (!path.extname(absolute) && fallbackRoot) return path.join(resolveRoot(fallbackRoot), absolute, '.scribe', 'ledger.json');
  if (!path.isAbsolute(value) && fallbackRoot) return path.resolve(resolveRoot(fallbackRoot), value);
  return absolute;
}

function rootForPath(file) {
  const absolute = path.resolve(file);
  return ['.scribe', '.documenter'].includes(path.basename(path.dirname(absolute))) ? path.dirname(path.dirname(absolute)) : null;
}

function unpackSaveArgs(first, second, third) {
  let ledger;
  let target;
  let options = typeof third === 'number' ? { expectedVersion: third } : (third ?? {});
  if (isLedger(first)) { ledger = first; target = second; }
  else { target = first; ledger = second; }
  if (!isLedger(ledger)) throw new Error('saveLedger requires a ledger object.');
  if (!isObject(options)) throw new Error('saveLedger options must be an object.');
  return { ledger, target, options };
}

export function createLedger(first = {}, second = {}) {
  const options = typeof first === 'string' ? { ...second, root: first } : { ...(isObject(first) ? first : {}), ...(isObject(second) ? second : {}) };
  const repository = repositoryFor(options);
  const ledger = {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    version: 0,
    repository,
    sourceSnapshotId: options.sourceSnapshotId ?? repository.sourceSnapshotId ?? null,
    claims: [],
    unknowns: [],
    updatedUtc: null,
  };
  if (ledger.sourceSnapshotId !== null) required(ledger.sourceSnapshotId, 'sourceSnapshotId');
  if (ledger.sourceSnapshotId !== null && repository.sourceSnapshotId === undefined) ledger.repository.sourceSnapshotId = ledger.sourceSnapshotId;
  return ledger;
}

function assertLedgerPath(file, rootHint) {
  if (!rootHint) return;
  const root = fs.realpathSync(rootHint);
  const absolute = path.resolve(file);
  const relation = path.relative(root, absolute);
  if (relation === '..' || relation.startsWith(`..${path.sep}`) || path.isAbsolute(relation)) throw new Error('Ledger path escapes the repository root.');
  let current = path.dirname(absolute);
  while (true) {
    let info;
    try { info = fs.lstatSync(current); } catch (error) { if (error.code === 'ENOENT') { const parent = path.dirname(current); if (parent === current) break; current = parent; continue; } throw error; }
    if (info.isSymbolicLink()) throw new Error('Ledger path uses a symlinked parent.');
    const realCurrent = fs.realpathSync(current);
    const realRelation = path.relative(root, realCurrent);
    if (realRelation === '..' || realRelation.startsWith(`..${path.sep}`) || path.isAbsolute(realRelation)) throw new Error('Ledger path uses a parent outside the repository root.');
    if (current === root) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

export function loadLedger(first, second = {}) {
  const options = isObject(first) ? first : (isObject(second) ? second : {});
  const target = typeof first === 'string' ? targetPath(first, null, options) : targetPath(options.path ?? options.file, null, options);
  assertLedgerPath(target, options.root ?? rootForPath(target));
  let bytes;
  try { bytes = fs.readFileSync(target); } catch (error) {
    if (error.code === 'ENOENT') {
      const root = options.root ?? rootForPath(target);
      const legacyTarget = root && target.endsWith(`${path.sep}.scribe${path.sep}dio-ledger.json`) ? [path.join(root, '.documenter', 'dio-ledger.json'), path.join(root, '.documenter', 'ledger.json')].find(candidate => fs.existsSync(candidate)) : null;
      if (legacyTarget) bytes = fs.readFileSync(legacyTarget);
      else return createLedger({ ...options, root });
    } else throw error;
  }
  let parsed;
  try { parsed = JSON.parse(bytes.toString('utf8')); } catch (error) { throw new Error(`Cannot read ledger: ${error.message}`); }
  return normaliseLedger(parsed, options.root ?? rootForPath(target));
}

export function saveLedger(first, second, third = {}) {
  const { ledger, target, options } = unpackSaveArgs(first, second, third);
  const file = targetPath(target, ledger, options);
  const rootHint = options.root ?? ledger.repository?.canonicalRoot ?? rootForPath(file);
  const candidate = normaliseLedger(ledger, rootHint);
  const expectedVersion = options.expectedVersion ?? candidate.version;
  integer(expectedVersion, 'expectedVersion', 0);
  if (candidate.version !== expectedVersion) throw new Error(`Ledger version conflict: candidate version ${candidate.version} does not match expected version ${expectedVersion}.`);
  const fsImpl = options.filesystem ?? options.fsImpl ?? options.fs ?? fs;
  assertLedgerPath(file, rootHint);
  const parent = path.dirname(file);
  fsImpl.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const lockPath = `${file}.lock`;
  let lockHeld = false;
  try {
    fsImpl.mkdirSync(lockPath, { mode: 0o700 });
    lockHeld = true;
    let current = null;
    try { current = loadLedger(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const actualVersion = current?.version ?? 0;
    if (actualVersion !== expectedVersion) {
      const error = new Error(`Ledger version conflict: expected ${expectedVersion}, found ${actualVersion}.`);
      error.code = 'DOCUMENTER_LEDGER_VERSION_CONFLICT';
      throw error;
    }
    const next = clone(candidate);
    next.version = expectedVersion + 1;
    next.updatedUtc = now();
    const bytes = Buffer.from(`${JSON.stringify(next, null, 2)}\n`);
    let targetInfo;
    try { targetInfo = fsImpl.lstatSync(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (targetInfo && (!targetInfo.isFile() || targetInfo.isSymbolicLink() || targetInfo.nlink > 1)) throw new Error('Refusing unsafe ledger target.');
    const temporary = `${file}.tmp-${crypto.randomUUID()}`;
    let fd;
    try {
      fd = fsImpl.openSync(temporary, 'wx', 0o600);
      fsImpl.writeFileSync(fd, bytes);
      if (typeof fsImpl.fsyncSync === 'function') fsImpl.fsyncSync(fd);
      fsImpl.closeSync(fd);
      fd = undefined;
      fsImpl.renameSync(temporary, file);
    } finally {
      if (fd !== undefined) fsImpl.closeSync(fd);
      try { fsImpl.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return next;
  } catch (error) {
    if (error.code === 'EEXIST') {
      const conflict = new Error('Ledger is locked by another writer.');
      conflict.code = 'DOCUMENTER_LEDGER_LOCKED';
      throw conflict;
    }
    throw error;
  } finally {
    if (lockHeld) {
      try { fsImpl.rmdirSync(lockPath); } catch {}
    }
  }
}

export function upsertClaim(ledger, claim) {
  if (!isLedger(ledger)) throw new Error('upsertClaim requires a ledger object.');
  const candidate = normaliseLedger(ledger, ledger.repository?.canonicalRoot);
  const next = normaliseClaim(claim, candidate);
  const index = candidate.claims.findIndex(item => item.claimId === next.claimId);
  if (index === -1) candidate.claims.push(next); else candidate.claims[index] = next;
  candidate.updatedUtc = now();
  Object.assign(ledger, candidate);
  return ledger;
}

function joinRoot(root, relativePath) {
  const absoluteRoot = resolveRoot(root);
  if (!absoluteRoot) return null;
  const candidate = path.resolve(absoluteRoot, ...relativePath.split('/'));
  if (candidate !== absoluteRoot && !candidate.startsWith(`${absoluteRoot}${path.sep}`)) throw new Error('Evidence path escapes repository root.');
  return candidate;
}

export function invalidateClaims(ledger, rootOrOptions = {}) {
  if (!isLedger(ledger)) throw new Error('invalidateClaims requires a ledger object.');
  const options = typeof rootOrOptions === 'string' ? { root: rootOrOptions } : (isObject(rootOrOptions) ? rootOrOptions : {});
  const root = options.root ?? ledger.repository?.canonicalRoot;
  const changedPaths = new Set((options.changedPaths ?? []).map(item => relative(item, 'changedPath')));
  const deletedPaths = new Set((options.deletedPaths ?? []).map(item => relative(item, 'deletedPath')));
  const candidate = normaliseLedger(ledger, root);
  for (const claim of candidate.claims) {
    if (claim.status === 'EXEMPT') continue;
    let reason = null;
    for (const evidence of claim.evidence) {
      if (!evidence.relativePath || !evidence.fileSha256) continue;
      if (deletedPaths.has(evidence.relativePath)) { reason = `Source deleted: ${evidence.relativePath}.`; break; }
      if (changedPaths.has(evidence.relativePath)) { reason = `Source changed: ${evidence.relativePath}.`; break; }
      const file = joinRoot(root, evidence.relativePath);
      if (!file) continue;
      let info;
      try { info = fs.lstatSync(file); } catch (error) { if (error.code === 'ENOENT') { reason = `Source deleted: ${evidence.relativePath}.`; break; } throw error; }
      if (!info.isFile() || info.isSymbolicLink()) { reason = `Source changed: ${evidence.relativePath}.`; break; }
      let bytes;
      try { bytes = fs.readFileSync(file); } catch { reason = `Source changed: ${evidence.relativePath}.`; break; }
      if (digest(bytes) !== evidence.fileSha256) { reason = `Source changed: ${evidence.relativePath}.`; break; }
    }
    if (reason) {
      claim.status = 'STALE';
      claim.invalidationReason = reason;
      claim.invalidatedUtc = now();
      claim.updatedUtc = claim.invalidatedUtc;
    }
  }
  candidate.updatedUtc = now();
  Object.assign(ledger, candidate);
  return ledger;
}

export function recordUnknown(ledger, unknown) {
  if (!isLedger(ledger)) throw new Error('recordUnknown requires a ledger object.');
  const candidate = normaliseLedger(ledger, ledger.repository?.canonicalRoot);
  const next = normaliseUnknown(unknown, candidate);
  const index = candidate.unknowns.findIndex(item => item.unknownId === next.unknownId);
  if (index === -1) candidate.unknowns.push(next); else candidate.unknowns[index] = next;
  candidate.updatedUtc = now();
  Object.assign(ledger, candidate);
  return ledger;
}

export function summarizeCoverage(input) {
  const ledger = normaliseLedger(input, input?.repository?.canonicalRoot);
  const byStatus = Object.fromEntries(CLAIM_STATUSES.map(item => [item, 0]));
  const byClassification = Object.fromEntries(EVIDENCE_CLASSIFICATIONS.map(item => [item, 0]));
  const sourceLinked = new Set();
  for (const claim of ledger.claims) {
    byStatus[claim.status] += 1;
    for (const evidence of claim.evidence) {
      byClassification[evidence.kind] += 1;
      if (evidence.relativePath) sourceLinked.add(claim.claimId);
    }
  }
  const totalClaims = ledger.claims.length;
  const exempt = byStatus.EXEMPT;
  const denominator = totalClaims - exempt;
  const verified = byStatus.VERIFIED;
  const unknowns = { total: ledger.unknowns.length, open: ledger.unknowns.filter(item => item.status === 'OPEN').length, resolved: ledger.unknowns.filter(item => item.status === 'RESOLVED').length };
  return {
    totalClaims,
    sourceLinkedClaims: sourceLinked.size,
    totalEvidence: Object.values(byClassification).reduce((sum, value) => sum + value, 0),
    byStatus,
    byClassification,
    claims: {
      total: totalClaims,
      current: totalClaims - byStatus.STALE,
      verified,
      inferred: byStatus.INFERRED,
      unverified: byStatus.UNVERIFIED,
      stale: byStatus.STALE,
      contradicted: byStatus.CONTRADICTED,
      exempt,
    },
    unknowns,
    openUnknowns: unknowns.open,
    coverage: {
      numerator: verified,
      denominator,
      ratio: denominator > 0 ? verified / denominator : null,
    },
  };
}
