import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { inventorySymbols } from '../symbols.mjs';

export const OPERATIONS = Object.freeze([
  'symbolSearch', 'symbolAt', 'references', 'callers', 'callees',
  'dependencies', 'dependents', 'impact', 'moduleGraph', 'indexInfo',
]);
export const QUERY_STATUSES = Object.freeze(['OK', 'EMPTY', 'UNSUPPORTED', 'ERROR', 'TIMEOUT', 'WRONG_PROJECT', 'STALE']);
export const TRUST_LEVELS = Object.freeze(['VERIFIED_SNAPSHOT', 'DISCOVERY_ONLY', 'UNUSABLE']);

const HASH = /^[a-f0-9]{64}$/;
const DEFAULT_EXCLUDES = new Set(['.git', '.hg', '.svn', '.scribe', '.documenter', '.codegraph', '.omp', '.runtime', '.overhaul', '.ui-design-studio', 'node_modules', '.venv', 'venv', '__pycache__', '.cache']);
const SOURCE_EXTENSIONS = new Set(['.c', '.cc', '.cpp', '.go', '.h', '.hpp', '.java', '.js', '.jsx', '.mjs', '.cjs', '.py', '.pyw', '.rs', '.ts', '.tsx']);
const MAX_FILES = 10000;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const freeze = value => {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) freeze(child);
  return Object.freeze(value);
};
const now = () => Number(process.hrtime.bigint()) / 1e6;

function required(value, name) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) throw new Error(`${name} must be a nonempty string.`);
}
function relative(value, name = 'path') {
  required(value, name);
  if (path.isAbsolute(value) || value.includes('\\') || value.split('/').some(part => !part || part === '.' || part === '..')) throw new Error(`${name} must be repository-relative.`);
}
function validHash(value, name) {
  if (typeof value !== 'string' || !HASH.test(value)) throw new Error(`${name} must be a lowercase SHA-256 hash.`);
}
function boundedInteger(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  return value;
}
function git(root, args) {
  try {
    const cleanEnvironment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
    const result = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-C', root, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
      env: { ...cleanEnvironment, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    });
    return result.status === 0 && !result.error ? result.stdout.trim() : null;
  } catch {
    return null;
  }
}
function real(value) {
  try { return fs.realpathSync(value); } catch { return path.resolve(value); }
}
function isInside(root, candidate) {
  const rel = path.relative(root, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}
function relativePath(root, absolute) {
  return path.relative(root, absolute).split(path.sep).join('/');
}
function listFiles(root, excludes = DEFAULT_EXCLUDES, maxFiles = MAX_FILES) {
  const output = [];
  const visit = rel => {
    if (output.length >= maxFiles) return;
    const absolute = rel ? path.join(root, ...rel.split('/')) : root;
    let entries;
    try { entries = fs.readdirSync(absolute, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (output.length >= maxFiles || excludes.has(entry.name)) continue;
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { visit(child); continue; }
      if (entry.isSymbolicLink()) continue;
      output.push(child);
    }
  };
  visit('');
  return output;
}
function sourceLike(rel) {
  return SOURCE_EXTENSIONS.has(path.extname(rel).toLowerCase()) || /(^|\/)(test|tests|spec|specs|fixtures?)(\/|\.|$)/i.test(rel);
}
function dirtyPaths(root) {
  const paths = [];
  const untracked = [];
  const status = git(root, ['status', '--porcelain=v1', '--untracked-files=all']);
  if (!status) return { paths, untracked };
  for (const line of status.split('\n')) {
    if (!line) continue;
    const raw = line.slice(3).split(' -> ').at(-1);
    if (!raw) continue;
    const rel = raw.replace(/^"|"$/g, '').replaceAll('\\', '/');
    if (!sourceLike(rel)) continue;
    let info;
    try { info = fs.lstatSync(path.join(root, ...rel.split('/'))); }
    catch (error) {
      if (error.code === 'ENOENT' && !line.startsWith('??')) paths.push(rel);
      continue;
    }
    if (!info.isFile() || info.isSymbolicLink()) continue;
    paths.push(rel);
    if (line.startsWith('??')) untracked.push(rel);
  }
  return { paths: [...new Set(paths)].sort(), untracked: [...new Set(untracked)].sort() };
}

export function buildRepositoryIdentity(root) {
  const canonicalRoot = real(root);
  if (!fs.statSync(canonicalRoot).isDirectory()) throw new Error('Repository root must be a directory.');
  const gitRoot = git(canonicalRoot, ['rev-parse', '--show-toplevel']);
  const gitCommon = git(canonicalRoot, ['rev-parse', '--git-common-dir']);
  const gitDir = git(canonicalRoot, ['rev-parse', '--git-dir']);
  const headOid = git(canonicalRoot, ['rev-parse', 'HEAD']);
  const branch = git(canonicalRoot, ['branch', '--show-current']);
  const objectFormat = git(canonicalRoot, ['rev-parse', '--show-object-format']) ?? 'filesystem';
  const remote = git(canonicalRoot, ['remote', 'get-url', 'origin']);
  const submodules = git(canonicalRoot, ['submodule', 'status', '--cached']) ?? '';
  const commonDir = gitCommon ? real(path.resolve(canonicalRoot, gitCommon)) : canonicalRoot;
  const worktreeDir = gitDir ? real(path.resolve(canonicalRoot, gitDir)) : canonicalRoot;
  const dirty = dirtyPaths(canonicalRoot);
  const repoId = sha256([gitRoot ? real(gitRoot) : canonicalRoot, commonDir, objectFormat, remote ?? '', submodules].join('\0'));
  const worktreeId = sha256([canonicalRoot, worktreeDir, branch ?? '', headOid ?? ''].join('\0'));
  return {
    canonicalRoot,
    repoId,
    worktreeId,
    headOid: headOid || null,
    gitCommonDir: commonDir,
    gitWorktreeDir: worktreeDir,
    objectFormat,
    remoteFingerprint: remote ? sha256(remote) : null,
    submoduleFingerprint: submodules ? sha256(submodules) : null,
    dirtyTracked: dirty.paths.length > 0,
    relevantUntracked: dirty.untracked,
  };
}

export function buildRunSnapshot(root, { identity = buildRepositoryIdentity(root), excludes = DEFAULT_EXCLUDES, maxFiles = MAX_FILES } = {}) {
  const canonicalRoot = identity.canonicalRoot;
  const paths = [];
  for (const relativePath of listFiles(canonicalRoot, excludes, maxFiles)) {
    const absolute = path.join(canonicalRoot, ...relativePath.split('/'));
    let stat;
    try { stat = fs.statSync(absolute); } catch { continue; }
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) continue;
    let bytes;
    try { bytes = fs.readFileSync(absolute); } catch { continue; }
    paths.push({ relativePath, mode: stat.mode & 0o777, size: bytes.length, contentSha256: sha256(bytes), source: sourceLike(relativePath) });
  }
  const selectedPaths = paths.filter(entry => entry.source || /(^|\/)(README|CHANGELOG|LICENSE|package|pyproject|Cargo|go|Makefile)/i.test(entry.relativePath));
  const sourceSnapshotId = sha256(JSON.stringify({ repoId: identity.repoId, worktreeId: identity.worktreeId, headOid: identity.headOid, paths }));
  return {
    runId: crypto.randomUUID(),
    repoId: identity.repoId,
    worktreeId: identity.worktreeId,
    headOid: identity.headOid,
    dirtyTracked: identity.dirtyTracked,
    untrackedIncluded: identity.relevantUntracked,
    paths,
    selectedPaths,
    sourceSnapshotId,
    ignoreFingerprint: sha256([...excludes].sort().join('\n')),
    configFingerprint: null,
    createdUtc: new Date().toISOString(),
    truncated: paths.length >= maxFiles,
  };
}

function sourceReference(snapshot, entry, symbol = null) {
  return {
    relativePath: entry.relativePath,
    fileSha256: entry.contentSha256,
    ...(symbol ? { startLine: symbol.startLine, endLine: symbol.endLine, symbolId: symbol.id } : {}),
    sourceSnapshotId: snapshot.sourceSnapshotId,
  };
}

function snapshotIndex(snapshot) {
  if (snapshot.pathIndex) return snapshot.pathIndex;
  const index = new Map(snapshot.paths.map(entry => [entry.relativePath, entry]));
  Object.defineProperty(snapshot, 'pathIndex', { value: index, enumerable: false });
  return index;
}

function snapshotEntry(snapshot, rel) {
  return snapshotIndex(snapshot).get(rel) ?? null;
}
function readStable(root, snapshot, rel) {
  const entry = snapshotEntry(snapshot, rel);
  if (!entry) return { status: 'EMPTY' };
  const absolute = path.join(root, ...rel.split('/'));
  let bytes;
  try { bytes = fs.readFileSync(absolute); } catch { return { status: 'STALE' }; }
  if (sha256(bytes) !== entry.contentSha256) return { status: 'STALE' };
  return { status: 'OK', entry, text: bytes.toString('utf8') };
}
function parseImports(rel, text) {
  const imports = [];
  const patterns = [
    /\bimport\s+(?:[^'";]+?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    /^\s*(?:from\s+([A-Za-z_][\w.]*)\s+import|import\s+([A-Za-z_][\w.]*))/gm,
  ];
  for (const pattern of patterns) for (const match of text.matchAll(pattern)) imports.push(match[1] ?? match[2]);
  return [...new Set(imports)].filter(Boolean).map(specifier => ({ from: rel, specifier }));
}
function nativeCapabilities() {
  return {
    schemaVersion: 1,
    providerId: 'native',
    available: true,
    implementationId: 'documenter-native-source',
    engineVersion: `node-${process.versions.node}`,
    adapterVersion: '1',
    operations: ['symbolSearch', 'symbolAt', 'dependencies', 'dependents', 'impact', 'moduleGraph', 'indexInfo'],
    provenanceFields: ['canonicalRoot', 'worktreeId', 'sourceSnapshotId', 'fileSha256', 'startLine', 'endLine'],
    indexOwner: 'Documenter source fallback',
    readOnly: true,
    projectBindingMethod: 'canonical-root-and-worktree-id',
    diagnostics: [],
  };
}
function readTersioStatus(root, ownerStatus) {
  if (typeof ownerStatus !== 'function') return { status: 'ERROR', diagnostics: [{ code: 'TERSIO_OWNER_TRANSPORT_UNAVAILABLE', message: 'No verified read-only Tersio owner transport is configured.' }] };
  try {
    const result = ownerStatus(root);
    if (!result || result.status !== 'OK') return result ?? { status: 'ERROR', diagnostics: [{ code: 'TERSIO_OWNER_STATUS_UNAVAILABLE', message: 'Owner status is unavailable.' }] };
    return result;
  } catch (error) {
    return { status: 'ERROR', diagnostics: [{ code: 'TERSIO_OWNER_STATUS_ERROR', message: error.message }] };
  }
}
function tersioCapabilities() {
  return {
    schemaVersion: 1,
    providerId: 'tersio-codegraph',
    available: true,
    implementationId: '@krtclcdy/tersio',
    engineVersion: '2.25.23',
    adapterVersion: '1',
    operations: ['indexInfo'],
    provenanceFields: ['projectRoot', 'syncMode', 'nodes', 'edges', 'files'],
    indexOwner: 'Tersio',
    readOnly: true,
    projectBindingMethod: 'status-project-root',
    diagnostics: [{ code: 'DISCOVERY_ONLY', message: 'Status does not expose source snapshot provenance; graph facts remain discovery-only.' }],
  };
}
const timedOut = deadlineAt => deadlineAt !== undefined && now() > deadlineAt;
function nativeQuery(root, snapshot, operation, args, maxResults, deadlineAt, cache = { symbols: new Map(), imports: new Map() }) {
  const cachedSymbols = (entry, text) => {
    const key = `${snapshot.sourceSnapshotId}:${entry.relativePath}`;
    if (!cache.symbols.has(key)) cache.symbols.set(key, inventorySymbols(entry.relativePath, text));
    return cache.symbols.get(key);
  };
  const cachedImports = (entry, text) => {
    const key = `${snapshot.sourceSnapshotId}:${entry.relativePath}`;
    if (!cache.imports.has(key)) cache.imports.set(key, parseImports(entry.relativePath, text));
    return cache.imports.get(key);
  };
  if (operation === 'indexInfo') return { result: { sourceSnapshotId: snapshot.sourceSnapshotId, files: snapshot.paths.length, selectedFiles: snapshot.selectedPaths.length, truncated: snapshot.truncated }, refs: [] };
  if (operation === 'symbolSearch') {
    const wanted = String(args.query ?? '').trim().toLowerCase();
    if (!wanted) throw new Error('symbolSearch requires args.query.');
    const found = [];
    for (const entry of snapshot.paths.filter(item => SOURCE_EXTENSIONS.has(path.extname(item.relativePath).toLowerCase()))) {
      if (timedOut(deadlineAt)) return { status: 'TIMEOUT' };
      const read = readStable(root, snapshot, entry.relativePath);
      if (read.status !== 'OK') return { status: read.status };
      const inventory = cachedSymbols(entry, read.text);
      for (const symbol of inventory.symbols ?? []) {
        if (!`${symbol.name} ${symbol.id}`.toLowerCase().includes(wanted)) continue;
        found.push({ ...symbol, path: entry.relativePath, adapter: inventory.adapter });
      }
    }
    found.sort((a, b) => a.path.localeCompare(b.path) || a.startLine - b.startLine || a.name.localeCompare(b.name));
    const result = found.slice(0, maxResults);
    return { result, refs: result.map(item => sourceReference(snapshot, snapshotEntry(snapshot, item.path), item)) , total: found.length };
  }
  if (operation === 'symbolAt') {
    relative(args.path, 'args.path');
    boundedInteger(args.line, 'args.line', 1, Number.MAX_SAFE_INTEGER);
    const read = readStable(root, snapshot, args.path);
    if (read.status !== 'OK') return { status: read.status };
    const inventory = cachedSymbols(snapshotEntry(snapshot, args.path), read.text);
    const result = (inventory.symbols ?? []).filter(symbol => symbol.startLine <= args.line && symbol.endLine >= args.line);
    return { result, refs: result.map(symbol => sourceReference(snapshot, snapshotEntry(snapshot, args.path), symbol)), total: result.length };
  }
  if (['dependencies', 'dependents', 'impact', 'moduleGraph'].includes(operation)) {
    const modules = [];
    for (const entry of snapshot.paths.filter(item => SOURCE_EXTENSIONS.has(path.extname(item.relativePath).toLowerCase()))) {
      if (timedOut(deadlineAt)) return { status: 'TIMEOUT' };
      const read = readStable(root, snapshot, entry.relativePath);
      if (read.status !== 'OK') return { status: read.status };
      for (const edge of cachedImports(entry, read.text)) modules.push(edge);
    }
    if (operation === 'moduleGraph') return { result: modules.slice(0, maxResults), refs: modules.slice(0, maxResults).map(edge => sourceReference(snapshot, snapshotEntry(snapshot, edge.from))), total: modules.length };
    const target = args.path ?? args.symbol;
    if (typeof target !== 'string' || !target) throw new Error(`${operation} requires args.path or args.symbol.`);
    const selected = operation === 'dependents'
      ? modules.filter(edge => edge.specifier === target || edge.specifier.endsWith(`/${target}`))
      : modules.filter(edge => edge.from === target || edge.specifier === target).map(edge => ({ ...edge, direction: 'outgoing' }));
    return { result: selected.slice(0, maxResults), refs: selected.slice(0, maxResults).map(edge => sourceReference(snapshot, snapshotEntry(snapshot, edge.from))), total: selected.length };
  }
  return { status: 'UNSUPPORTED' };
}

function makeResult({ status = 'OK', trust = 'VERIFIED_SNAPSHOT', providerId, capabilities, result, refs = [], total = result?.length ?? 0, maxResults, elapsedMs = 0, diagnostics = [], attempts = [], fallback = null, repo }) {
  const bounded = Array.isArray(result) ? result.slice(0, maxResults) : result;
  const returned = Array.isArray(bounded) ? bounded.length : result === undefined ? 0 : 1;
  const truncated = total > returned;
  return freeze({ schemaVersion: 1, status, trust, providerId, implementationId: capabilities?.implementationId ?? null, repo, index: { owner: capabilities?.indexOwner ?? null, id: null, generation: null, revision: null }, result: bounded, sourceReferences: refs.slice(0, maxResults), bounds: { requested: maxResults, returned, truncated }, elapsedMs: Math.max(0, elapsedMs), diagnostics, attempts, fallback });
}

export function createCodeIntelligenceProvider({ root, useTersio = true, ownerStatus = null, maxFiles = MAX_FILES } = {}) {
  const identity = buildRepositoryIdentity(root);
  const snapshot = buildRunSnapshot(identity.canonicalRoot, { identity, maxFiles });
  const native = nativeCapabilities();
  const tersioEnabled = useTersio && typeof ownerStatus === 'function';
  let tersioResult;
  const readTersio = () => {
    if (tersioResult === undefined) tersioResult = readTersioStatus(identity.canonicalRoot, ownerStatus);
    return tersioResult;
  };
  const capabilitiesFor = () => {
    if (!tersioEnabled) return native;
    const observed = readTersio();
    return observed.status === 'OK' ? { ...tersioCapabilities(), diagnostics: [...tersioCapabilities().diagnostics] } : native;
  };
  const symbolCache = new Map();
  const importCache = new Map();
  const query = async request => {
    const started = now();
    const operation = request?.operation;
    if (!OPERATIONS.includes(operation)) throw new Error(`Unsupported intelligence operation: ${operation}`);
    const maxResults = boundedInteger(request.maxResults ?? request.bounds?.maxResults ?? 100, 'maxResults', 1, 1000);
    const deadlineMs = boundedInteger(request.deadlineMs ?? request.bounds?.deadlineMs ?? 5000, 'deadlineMs', 10, 120000);
    const suppliedRepo = request.repo;
    if (suppliedRepo && suppliedRepo.repoId !== identity.repoId || suppliedRepo && suppliedRepo.worktreeId !== identity.worktreeId || suppliedRepo && suppliedRepo.canonicalRoot !== identity.canonicalRoot) {
      return makeResult({ status: 'WRONG_PROJECT', trust: 'UNUSABLE', providerId: 'registry', maxResults, elapsedMs: now() - started, diagnostics: [{ code: 'PROVIDER_WRONG_PROJECT', message: 'Query repository identity does not match the bound worktree.' }], repo: identity });
    }
    const attempts = [];
    const candidates = [];
    if (tersioEnabled && operation === 'indexInfo') candidates.push({ id: 'tersio-codegraph', caps: tersioCapabilities(), observed: readTersio() });
    candidates.push({ id: 'native', caps: native });
    for (const candidate of candidates) {
      const attemptStart = now();
      if (candidate.id === 'tersio-codegraph') {
        if (candidate.observed.status !== 'OK') {
          attempts.push({ providerId: candidate.id, status: candidate.observed.status, elapsedMs: now() - attemptStart, diagnostics: candidate.observed.diagnostics });
          continue;
        }
        const expected = candidate.observed.statusData.projectRoot;
        if (expected !== identity.canonicalRoot) {
          return makeResult({ status: 'WRONG_PROJECT', trust: 'UNUSABLE', providerId: candidate.id, capabilities: candidate.caps, maxResults, elapsedMs: now() - started, attempts, diagnostics: [{ code: 'PROVIDER_WRONG_PROJECT', message: 'Tersio CodeGraph status names a different project root.' }], repo: identity });
        }
        const statusData = candidate.observed.statusData;
        const result = { ...statusData, providerId: candidate.id, trust: 'DISCOVERY_ONLY', sourceSnapshotId: null };
        attempts.push({ providerId: candidate.id, status: 'OK', elapsedMs: now() - attemptStart });
        return makeResult({ result, trust: 'DISCOVERY_ONLY', providerId: candidate.id, capabilities: candidate.caps, maxResults, elapsedMs: now() - started, attempts, diagnostics: candidate.caps.diagnostics, repo: identity });
      }
      if (!candidate.caps.operations.includes(operation)) {
        attempts.push({ providerId: candidate.id, status: 'UNSUPPORTED', elapsedMs: now() - attemptStart, diagnostics: [{ code: 'UNSUPPORTED', message: `${candidate.id} does not advertise ${operation}.` }] });
        continue;
      }
      try {
        const answer = nativeQuery(identity.canonicalRoot, snapshot, operation, request.args ?? {}, maxResults, started + deadlineMs, { symbols: symbolCache, imports: importCache });
        const status = answer.status ?? (answer.total === 0 ? 'EMPTY' : 'OK');
        const trust = (['dependencies', 'dependents', 'impact', 'moduleGraph'].includes(operation) && (status === 'OK' || status === 'EMPTY')) ? 'DISCOVERY_ONLY' : status === 'OK' || status === 'EMPTY' ? 'VERIFIED_SNAPSHOT' : 'UNUSABLE';
        attempts.push({ providerId: candidate.id, status, elapsedMs: now() - attemptStart });
        if (status === 'STALE') continue;
        return makeResult({ status, trust, providerId: candidate.id, capabilities: candidate.caps, result: answer.result, refs: answer.refs, total: answer.total, maxResults, elapsedMs: now() - started, attempts, repo: identity });
      } catch (error) {
        attempts.push({ providerId: candidate.id, status: 'ERROR', elapsedMs: now() - attemptStart, diagnostics: [{ code: 'NATIVE_QUERY_ERROR', message: error.message }] });
      }
      if (now() - started > deadlineMs) break;
    }
    return makeResult({ status: attempts.at(-1)?.status === 'STALE' ? 'STALE' : 'UNSUPPORTED', trust: 'UNUSABLE', providerId: 'registry', maxResults, elapsedMs: now() - started, attempts, fallback: attempts.length > 1 ? { reason: 'provider-fallback' } : null, repo: identity });
  };
  return {
    identity: freeze(clone(identity)),
    snapshot: freeze(clone(snapshot)),
    async probe() { return freeze(clone(capabilitiesFor())); },
    query,
  };
}
export function createQuery(input = {}) {
  if (!OPERATIONS.includes(input.operation)) throw new Error(`Unsupported intelligence operation: ${input.operation}`);
  const maxResults = boundedInteger(input.maxResults ?? input.bounds?.maxResults ?? 100, 'maxResults', 1, 1000);
  const deadlineMs = boundedInteger(input.deadlineMs ?? input.bounds?.deadlineMs ?? 5000, 'deadlineMs', 10, 120000);
  if (!input.repo || typeof input.repo !== 'object') throw new Error('repo identity is required.');
  return freeze({ schemaVersion: 1, repo: clone(input.repo), operation: input.operation, args: clone(input.args ?? {}), bounds: { maxResults, deadlineMs } });
}

export function normalizeResult(result, request = {}) {
  const maxResults = request.bounds?.maxResults ?? request.maxResults ?? 100;
  const status = QUERY_STATUSES.includes(result?.status) ? result.status : 'ERROR';
  const trust = TRUST_LEVELS.includes(result?.trust) ? result.trust : 'UNUSABLE';
  const values = Array.isArray(result?.result) ? result.result.slice(0, maxResults) : result?.result;
  const returned = Array.isArray(values) ? values.length : values === undefined ? 0 : 1;
  return freeze({ schemaVersion: 1, status, trust, providerId: result?.providerId ?? 'unknown', implementationId: result?.implementationId ?? null, repo: result?.repo ?? request.repo ?? null, index: result?.index ?? { owner: null, id: null, generation: null, revision: null }, result: values, sourceReferences: (result?.sourceReferences ?? []).slice(0, maxResults), bounds: { requested: maxResults, returned, truncated: result?.bounds?.truncated ?? (Array.isArray(result?.result) && result.result.length > returned) }, elapsedMs: result?.elapsedMs ?? 0, diagnostics: result?.diagnostics ?? [], attempts: result?.attempts ?? [], fallback: result?.fallback ?? null });
}

export const createRepoIdentity = buildRepositoryIdentity;

export function createProviderRegistry(providers = []) {
  const candidates = [...providers];
  return {
    async probe(repo) {
      const results = [];
      for (const provider of candidates) {
        if (typeof provider.probe !== 'function') continue;
        try { results.push(await provider.probe(repo)); } catch (error) { results.push({ available: false, providerId: provider.providerId ?? 'unknown', diagnostics: [{ code: 'PROBE_ERROR', message: error.message }] }); }
      }
      return results;
    },
    async query(request) {
      const attempts = [];
      for (const provider of candidates) {
        if (typeof provider.query !== 'function') continue;
        const result = normalizeResult(await provider.query(request), request);
        attempts.push({ providerId: result.providerId, status: result.status });
        if (['OK', 'EMPTY'].includes(result.status)) return normalizeResult({ ...result, attempts }, request);
      }
      return normalizeResult({ status: 'UNSUPPORTED', trust: 'UNUSABLE', providerId: 'registry', attempts }, request);
    },
  };
}
