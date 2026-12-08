import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const CANONICAL = '.scribe';
const LEGACY = '.documenter';
const STAGING = '.scribe.migration';
const RECEIPT = 'migration-receipt.json';
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const HASH = /^[a-f0-9]{64}$/;
const APP_VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const encoder = new TextDecoder('utf-8', { fatal: true });
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const fail = message => { throw new Error(message); };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function rootPath(root) {
  if (typeof root !== 'string' || !root.trim()) fail('root must identify a directory.');
  const absolute = fs.realpathSync(path.resolve(root));
  if (!fs.statSync(absolute).isDirectory()) fail('root must identify a directory.');
  return absolute;
}

function lstatMaybe(target) {
  try { return fs.lstatSync(target); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function checkDirectory(target, name) {
  const info = lstatMaybe(target);
  if (!info) return false;
  if (info.isSymbolicLink()) fail(`Refusing symbolic-link state path: ${name}`);
  if (!info.isDirectory()) fail(`Expected a state directory: ${name}`);
  return true;
}

function checkRelative(rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\\') || rel.startsWith('/') || /^[A-Za-z]:/.test(rel) || rel.split('/').some(part => !part || part === '.' || part === '..')) {
    fail(`Refusing unsafe state path: ${rel}`);
  }
  return rel;
}

function safeTarget(root, rel) {
  checkRelative(rel);
  let cursor = root;
  const parts = rel.split('/');
  for (let index = 0; index < parts.length; index++) {
    cursor = path.join(cursor, parts[index]);
    const info = lstatMaybe(cursor);
    if (!info) continue;
    if (info.isSymbolicLink()) fail(`Refusing symbolic-link state path: ${rel}`);
    if (index < parts.length - 1 && !info.isDirectory()) fail(`State path parent is not a directory: ${rel}`);
  }
  return cursor;
}

function readFile(root, rel) {
  const target = safeTarget(root, rel);
  let fd;
  try {
    fd = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const info = fs.fstatSync(fd);
    if (!info.isFile()) fail(`Expected regular state file: ${rel}`);
    if (info.nlink > 1) fail(`Refusing hardlinked state file: ${rel}`);
    if (info.size > MAX_FILE_BYTES) fail(`State file exceeds the ${MAX_FILE_BYTES}-byte limit: ${rel}`);
    return fs.readFileSync(fd);
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}

function readJSON(root, rel) {
  const bytes = readFile(root, rel);
  try { return JSON.parse(encoder.decode(bytes)); } catch (error) {
    fail(`Cannot read ${rel}: ${error.message}`);
  }
}

function pathExists(root, rel) {
  return lstatMaybe(safeTarget(root, rel));
}

function inspectSchema(root, directory, exists) {
  if (!exists) return { exists: false, schemaStatus: 'absent', schemaVersion: null };
  const configInfo = pathExists(root, `${directory}/config.json`);
  if (!configInfo) {
    const entries = fs.readdirSync(path.join(root, directory));
    const meaningful = entries.filter(name => name !== 'write.lock' && name !== RECEIPT);
    return { exists: true, schemaStatus: meaningful.length ? 'incomplete' : 'empty', schemaVersion: null };
  }
  const config = readJSON(root, `${directory}/config.json`);
  if (!isObject(config)) return { exists: true, schemaStatus: 'incomplete', schemaVersion: null };
  const schemaVersion = config.schemaVersion ?? config.version ?? 1;
  if (schemaVersion !== 1 && schemaVersion !== 2) {
    return { exists: true, schemaStatus: 'unsupported', schemaVersion };
  }
  if (schemaVersion === 2) {
    const setsInfo = pathExists(root, `${directory}/sets.json`);
    if (!setsInfo) return { exists: true, schemaStatus: 'incomplete', schemaVersion };
    const sets = readJSON(root, `${directory}/sets.json`);
    if (!isObject(sets) || sets.schemaVersion !== 2 || !Array.isArray(sets.sets)) {
      return { exists: true, schemaStatus: 'incomplete', schemaVersion };
    }
  }
  return { exists: true, schemaStatus: 'supported', schemaVersion };
}

function safeManifest(root, directory) {
  const entries = [];
  const visit = (prefix = '') => {
    const absolute = prefix ? path.join(root, directory, ...prefix.split('/')) : path.join(root, directory);
    for (const name of fs.readdirSync(absolute).sort()) {
      if (!prefix && ['write.lock', 'token-usage.lock'].includes(name)) continue;
      checkRelative(name);
      const rel = prefix ? `${prefix}/${name}` : name;
      const target = safeTarget(root, `${directory}/${rel}`);
      const info = fs.lstatSync(target);
      if (info.isSymbolicLink()) fail(`Refusing symbolic-link state path: ${directory}/${rel}`);
      if (info.isDirectory()) {
        entries.push({ path: rel, kind: 'directory' });
        visit(rel);
        continue;
      }
      if (!info.isFile()) fail(`Refusing special state file: ${directory}/${rel}`);
      if (info.nlink > 1) fail(`Refusing hardlinked state file: ${directory}/${rel}`);
      if (info.size > MAX_FILE_BYTES) fail(`State file exceeds the ${MAX_FILE_BYTES}-byte limit: ${directory}/${rel}`);
      const bytes = readFile(root, `${directory}/${rel}`);
      entries.push({ path: rel, kind: 'file', bytes: bytes.length, sha256: digest(bytes) });
    }
  };
  visit();
  entries.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : left.kind < right.kind ? -1 : left.kind > right.kind ? 1 : 0);
  return entries;
}

function sourceDigest(entries) {
  return digest(JSON.stringify(entries));
}

function receiptPath(directory) {
  return `${directory}/${RECEIPT}`;
}

function validateReceipt(value, { phases = ['copying', 'verified', 'published'] } = {}) {
  if (!isObject(value) || value.version !== 1 || typeof value.migrationId !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(value.migrationId) || value.source !== LEGACY || value.destination !== CANONICAL || !phases.includes(value.phase) || !HASH.test(value.sourceDigest ?? '') || !Number.isSafeInteger(value.entryCount) || value.entryCount < 0) {
    fail('Invalid .scribe migration receipt.');
  }
  return value;
}

function readReceipt(root, directory, { phases } = {}) {
  const rel = receiptPath(directory);
  if (!pathExists(root, rel)) return null;
  return validateReceipt(readJSON(root, rel), { phases });
}

function syncDirectory(target) {
  const fd = fs.openSync(target, fs.constants.O_RDONLY);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function atomicJSON(root, directory, name, value) {
  const rel = `${directory}/${name}`;
  const target = safeTarget(root, rel);
  const existing = lstatMaybe(target);
  if (existing && (!existing.isFile() || existing.isSymbolicLink() || existing.nlink > 1)) fail(`Refusing unsafe state output: ${rel}`);
  const temporary = `${directory}/.${name}.tmp-${crypto.randomUUID()}`;
  const tempTarget = safeTarget(root, temporary);
  let fd;
  try {
    fd = fs.openSync(tempTarget, 'wx', 0o600);
    fs.writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`);
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    safeTarget(root, rel);
    fs.renameSync(tempTarget, target);
    syncDirectory(path.dirname(target));
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(tempTarget); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function makeDirectory(root, rel) {
  const target = safeTarget(root, rel);
  try { fs.mkdirSync(target, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  if (!checkDirectory(target, rel)) fail(`Cannot create state directory: ${rel}`);
}

function mkdirParents(root, rel) {
  const parent = path.posix.dirname(rel);
  if (parent === '.') return;
  let cursor = '';
  for (const part of parent.split('/')) {
    cursor = cursor ? `${cursor}/${part}` : part;
    makeDirectory(root, cursor);
  }
}

function writeBytes(root, rel, bytes) {
  mkdirParents(root, rel);
  const target = safeTarget(root, rel);
  const existing = lstatMaybe(target);
  if (existing && (!existing.isFile() || existing.isSymbolicLink() || existing.nlink > 1)) fail(`Refusing unsafe staged file: ${rel}`);
  let fd;
  try {
    fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW || 0), 0o600);
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally { if (fd !== undefined) fs.closeSync(fd); }
  syncDirectory(path.dirname(target));
}

function removeReceiptTemps(root, directory) {
  const absolute = path.join(root, directory);
  for (const name of fs.readdirSync(absolute)) {
    if (!/^\.migration-receipt\.json\.tmp-[0-9a-f-]+$/.test(name)) continue;
    const rel = `${directory}/${name}`;
    const info = pathExists(root, rel);
    if (!info?.isFile() || info.nlink > 1) fail(`Refusing unsafe migration temporary: ${rel}`);
    fs.unlinkSync(safeTarget(root, rel));
  }
}

function writeReceipt(root, directory, receipt) {
  atomicJSON(root, directory, RECEIPT, receipt);
}

function compareManifest(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function stageEntries(root) {
  const entries = safeManifest(root, STAGING);
  return entries.filter(entry => entry.path !== RECEIPT && !entry.path.startsWith(`.${RECEIPT}.tmp-`));
}

function ensureStageFiles(root, entries) {
  for (const entry of entries) {
    const rel = `${STAGING}/${entry.path}`;
    if (entry.kind === 'directory') {
      makeDirectory(root, rel);
      continue;
    }
    const sourceBytes = readFile(root, `${LEGACY}/${entry.path}`);
    if (sourceBytes.length !== entry.bytes || digest(sourceBytes) !== entry.sha256) fail(`Legacy state changed during migration: ${entry.path}`);
    const targetInfo = pathExists(root, rel);
    if (targetInfo?.isFile()) {
      const stagedBytes = readFile(root, rel);
      if (stagedBytes.length === entry.bytes && digest(stagedBytes) === entry.sha256) continue;
    } else if (targetInfo) {
      fail(`Refusing unsafe staged file: ${rel}`);
    }
    writeBytes(root, rel, sourceBytes);
  }
}

function stageReceipt(root, sourceEntries) {
  removeReceiptTemps(root, STAGING);
  const receiptInfo = pathExists(root, receiptPath(STAGING));
  if (receiptInfo) {
    const receipt = readReceipt(root, STAGING);
    if (receipt.sourceDigest !== sourceDigest(sourceEntries) || receipt.entryCount !== sourceEntries.length) {
      fail('Legacy state changed during migration; refusing to resume.');
    }
    return receipt;
  }
  const existing = fs.readdirSync(path.join(root, STAGING));
  const unknown = existing.filter(name => name !== 'write.lock' && !/^\.migration-receipt\.json\.tmp-[0-9a-f-]+$/.test(name));
  if (unknown.length) fail('Incomplete state migration staging directory; refusing to overwrite it.');
  const legacyConfig = readJSON(root, `${LEGACY}/config.json`);
  const sourceSchemaVersion = legacyConfig?.schemaVersion ?? legacyConfig?.version ?? 1;
  const receipt = {
    version: 1,
    migrationId: crypto.randomUUID(),
    phase: 'copying',
    source: LEGACY,
    destination: CANONICAL,
    sourceSchemaVersion,
    targetSchemaVersion: 2,
    applicationVersion: APP_VERSION,
    sourceDigest: sourceDigest(sourceEntries),
    entryCount: sourceEntries.length,
    backupIdentity: sourceDigest(sourceEntries),
    validation: { status: 'pending' },
    errors: [],
    recoveryRequired: false,
    createdAt: new Date().toISOString(),
  };
  writeReceipt(root, STAGING, receipt);
  return receipt;
}


function performMigration(root, sourceEntries, receipt) {
  ensureStageFiles(root, sourceEntries);
  const stagedEntries = stageEntries(root);
  if (!compareManifest(stagedEntries, sourceEntries) || !compareManifest(safeManifest(root, LEGACY), sourceEntries)) {
    fail('State migration copy verification failed.');
  }
  if (receipt.phase === 'copying') {
    receipt = { ...receipt, phase: 'verified', validation: { status: 'verified', entryCount: sourceEntries.length }, verifiedAt: new Date().toISOString() };
    writeReceipt(root, STAGING, receipt);
  }
  const canonicalInfo = lstatMaybe(path.join(root, CANONICAL));
  if (canonicalInfo) fail('Both .scribe and .documenter exist without a published migration receipt.');
  fs.renameSync(path.join(root, STAGING), path.join(root, CANONICAL));
  syncDirectory(root);
  const published = { ...receipt, phase: 'published', validation: { status: 'complete', entryCount: sourceEntries.length }, publishedAt: new Date().toISOString() };
  writeReceipt(root, CANONICAL, published);
}

function inspectStage(root, hasLegacy, hasCanonical, legacySchema) {
  const exists = checkDirectory(path.join(root, STAGING), STAGING);
  if (!exists) return { receiptStatus: 'absent', migrationPhase: hasLegacy && !hasCanonical ? 'not-started' : 'not-applicable' };
  if (hasCanonical || !hasLegacy || legacySchema.schemaStatus !== 'supported') fail('Incomplete or conflicting state migration staging directory.');
  const receipt = readReceipt(root, STAGING, { phases: ['copying', 'verified'] });
  if (!receipt) {
    const entries = fs.readdirSync(path.join(root, STAGING)).filter(name => name !== 'write.lock' && !/^\.migration-receipt\.json\.tmp-[0-9a-f-]+$/.test(name));
    if (entries.length) fail('Incomplete state migration staging directory.');
    return { receiptStatus: 'absent', migrationPhase: 'not-started' };
  }
  const sourceEntries = safeManifest(root, LEGACY);
  if (receipt.entryCount !== sourceEntries.length || receipt.sourceDigest !== sourceDigest(sourceEntries)) {
    fail('Legacy state diverges from its migration receipt.');
  }
  const stagedEntries = stageEntries(root);
  const sourceByPath = new Map(sourceEntries.map(entry => [entry.path, entry]));
  for (const entry of stagedEntries) {
    const source = sourceByPath.get(entry.path);
    if (!source || source.kind !== entry.kind || (receipt.phase === 'verified' && !compareManifest([entry], [source]))) fail('Migration staging copy contains divergent state.');
  }
  if (receipt.phase === 'verified' && !compareManifest(stagedEntries, sourceEntries)) {
    fail('Verified migration staging copy is incomplete or divergent.');
  }
  return { receiptStatus: receipt.phase, migrationPhase: receipt.phase };
}

function inspect(root) {
  const canonicalExists = checkDirectory(path.join(root, CANONICAL), CANONICAL);
  const legacyExists = checkDirectory(path.join(root, LEGACY), LEGACY);
  const canonical = inspectSchema(root, CANONICAL, canonicalExists);
  const legacy = inspectSchema(root, LEGACY, legacyExists);
  for (const [name, state] of [[CANONICAL, canonical], [LEGACY, legacy]]) {
    if (state.schemaStatus === 'unsupported') fail(`Unsupported state schema ${state.schemaVersion} in ${name}/config.json.`);
    if (state.schemaStatus === 'incomplete') fail(`Incomplete state in ${name}; refusing to continue.`);
  }
  if (canonicalExists && canonical.schemaStatus === 'supported') safeManifest(root, CANONICAL);
  const stage = inspectStage(root, legacyExists, canonicalExists, legacy);
  let receiptStatus = stage.receiptStatus;
  let migrationPhase = stage.migrationPhase;
  if (canonicalExists && legacyExists) {
    const receipt = readReceipt(root, CANONICAL, { phases: ['verified', 'published'] });
    if (!receipt) fail('State conflict: both .scribe and .documenter exist without a proven migration receipt.');
    const sourceEntries = safeManifest(root, LEGACY);
    if (receipt.entryCount !== sourceEntries.length || receipt.sourceDigest !== sourceDigest(sourceEntries)) {
      fail('State conflict: .documenter diverges from its migration receipt.');
    }
    if (stage.receiptStatus !== 'absent') fail('State conflict: an unexpected migration staging directory exists.');
    receiptStatus = receipt.phase;
    migrationPhase = receipt.phase;
  } else if (canonicalExists) {
    const receipt = readReceipt(root, CANONICAL);
    if (receipt && receipt.phase !== 'published' && receipt.phase !== 'verified') fail('Incomplete canonical state migration.');
    receiptStatus = receipt?.phase ?? 'absent';
    migrationPhase = receipt ? receipt.phase : 'not-applicable';
  } else if (legacyExists) {
    receiptStatus = stage.receiptStatus;
    migrationPhase = stage.migrationPhase;
  } else if (lstatMaybe(path.join(root, STAGING))) {
    fail('Orphaned state migration staging directory; refusing to continue.');
  } else {
    receiptStatus = 'absent';
    migrationPhase = 'not-applicable';
  }

  const selected = canonicalExists ? CANONICAL : legacyExists ? LEGACY : CANONICAL;
  const schema = canonicalExists ? canonical : legacyExists ? legacy : { schemaStatus: 'empty', schemaVersion: null };
  return {
    canonical: { ...canonical, path: CANONICAL },
    legacy: { ...legacy, path: LEGACY },
    schemaStatus: schema.schemaStatus,
    schemaVersion: schema.schemaVersion,
    receiptStatus,
    migrationPhase,
    readTarget: selected,
    writableTarget: CANONICAL,
    lockTarget: canonicalExists || !legacyExists ? CANONICAL : LEGACY,
  };
}

function backupSummary(root, directory) {
  const target = path.join(root, directory);
  const info = lstatMaybe(target);
  if (!info) return { path: directory, exists: false };
  const entries = safeManifest(root, directory);
  return { path: directory, exists: true, entryCount: entries.length, digest: sourceDigest(entries), bytes: entries.filter(entry => entry.kind === 'file').reduce((total, entry) => total + entry.bytes, 0), entries };
}

export function inspectStateBackups(root) {
  const absolute = rootPath(root);
  try {
    const status = inspect(absolute);
    return { ok: true, backups: { canonical: backupSummary(absolute, CANONICAL), legacy: backupSummary(absolute, LEGACY) }, receiptStatus: status.receiptStatus, migrationPhase: status.migrationPhase };
  } catch (error) {
    return { ok: false, backups: { canonical: null, legacy: null }, error: error.message, recovery: 'Preserve state directories and inspect the reported paths before applying repair.' };
  }
}

export function repairState(root, { dryRun = true } = {}) {
  const absolute = rootPath(root);
  const plan = { repairId: crypto.randomUUID(), operation: 'repair-state', risk: 'safe-only', dryRun, action: 'verify-state' };
  try {
    const status = inspect(absolute);
    if (status.legacy.exists && !status.canonical.exists) plan.action = 'resume-or-complete-migration';
    if (dryRun) return { ok: true, plan, state: status };
    const state = resolveState(absolute, { mutate: plan.action === 'resume-or-complete-migration' });
    return { ok: true, plan: { ...plan, verified: true }, state };
  } catch (error) {
    return { ok: false, plan, error: error.message, recovery: 'No files were deleted. Preserve the state directories and review Doctor output.' };
  }
}

export function restoreStateBackup(root, { backup = 'legacy', dryRun = true } = {}) {
  const absolute = rootPath(root);
  if (backup !== 'legacy') return { ok: false, error: `Unknown state backup: ${backup}` };
  try {
    const status = inspect(absolute);
    if (!status.legacy.exists) return { ok: false, error: 'No retained .documenter state exists.' };
    const plan = { restoreId: crypto.randomUUID(), operation: 'restore-state-backup', source: LEGACY, destination: CANONICAL, dryRun, destructive: status.canonical.exists };
    if (status.canonical.exists) return { ok: false, plan, error: 'Refusing to overwrite valid .scribe state. Create a recovery copy and review the conflict first.' };
    if (dryRun) return { ok: true, plan, state: status };
    const state = resolveState(absolute, { mutate: true });
    return { ok: true, plan: { ...plan, verified: true }, state };
  } catch (error) {
    return { ok: false, error: error.message, recovery: 'No files were deleted.' };
  }
}

/** Resolve canonical and retained legacy state. `mutate` permits migration or fresh `.scribe` creation. */
export function resolveState(root, { mutate = false } = {}) {
  const absolute = rootPath(root);
  let status = inspect(absolute);
  if (!mutate) return status;
  if (status.readTarget === LEGACY) {
    const sourceEntries = safeManifest(absolute, LEGACY);
    if (sourceEntries.some(entry => entry.path === RECEIPT)) fail(`Legacy state reserves ${RECEIPT}; migration cannot continue safely.`);
    const stageExists = checkDirectory(path.join(absolute, STAGING), STAGING);
    if (!stageExists) makeDirectory(absolute, STAGING);
    const receipt = stageReceipt(absolute, sourceEntries);
    performMigration(absolute, sourceEntries, receipt);
    status = inspect(absolute);
  } else if (status.readTarget === CANONICAL && !status.canonical.exists) {
    makeDirectory(absolute, CANONICAL);
    status = inspect(absolute);
  } else if (status.receiptStatus === 'verified' && status.canonical.exists && status.legacy.exists) {
    const receipt = readReceipt(absolute, CANONICAL, { phases: ['verified'] });
    writeReceipt(absolute, CANONICAL, { ...receipt, phase: 'published', publishedAt: new Date().toISOString() });
    status = inspect(absolute);
  }
  return status;
}

/** Return the state directory as an absolute path. Default reads legacy without creating; `{ mutate: true }` migrates or creates `.scribe`. */
export function statePath(root, options = {}) {
  try {
    const status = resolveState(root, options);
    return path.join(rootPath(root), options.mutate ? status.writableTarget : status.readTarget);
  } catch (error) {
    if (options.allowIncomplete !== true) throw error;
    const absolute = rootPath(root);
    const canonical = path.join(absolute, CANONICAL);
    if (!checkDirectory(canonical, CANONICAL) || lstatMaybe(path.join(canonical, 'config.json'))) throw error;
    return canonical;
  }
}
