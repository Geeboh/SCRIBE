import crypto from 'node:crypto';

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sorted = values => [...new Set(values)].sort((a, b) => a.localeCompare(b));

function keyFor(value) {
  return sha256(JSON.stringify(value, Object.keys(value).sort()));
}
function sourcePaths(claim) {
  return (claim.evidence ?? claim.evidenceRefs ?? []).flatMap(item => {
    const path = item.relativePath ?? item.path;
    return typeof path === 'string' ? [path] : [];
  });
}
function actionFor(claim, changed, manual) {
  const paths = sourcePaths(claim);
  const affected = paths.filter(path => changed.has(path));
  if (!affected.length) return { action: 'NO_CHANGE', reason: manual ? 'No referenced source path changed; preserve manual content.' : 'No referenced source path changed.', paths };
  if (manual) return { action: 'PRESERVE', reason: 'Referenced source changed, but the document is human-managed; flag for review instead of overwriting.', paths: affected, risk: 'high' };
  return { action: 'REVERIFY', reason: `Referenced source changed: ${affected.join(', ')}.`, paths: affected, risk: 'medium' };
}

export function buildImpactPlan({ runId = crypto.randomUUID(), baseSnapshotId, targetSnapshotId, changes = [], claims = [], documents = [], dependencies = null, maxDecisions = 10000 } = {}) {
  if (typeof baseSnapshotId !== 'string' || typeof targetSnapshotId !== 'string') throw new Error('baseSnapshotId and targetSnapshotId are required.');
  const changed = new Set(changes.map(change => change.path ?? change.relativePath).filter(Boolean));
  const manual = new Map(documents.map(document => [document.docId ?? document.path, document.manual === true || document.policy === 'human']));
  const decisions = [];
  for (const claim of claims.slice(0, maxDecisions)) {
    if (!claim.claimId || !claim.docId || !claim.sectionAnchor) continue;
    const choice = actionFor(claim, changed, manual.get(claim.docId) === true);
    decisions.push({ docId: claim.docId, sectionAnchor: claim.sectionAnchor, action: choice.action, reason: choice.reason, sourcePaths: sorted(choice.paths), ...(claim.claimId ? { claimIds: [claim.claimId] } : {}), ...(choice.risk ? { risk: choice.risk } : {}) });
  }
  const knownDocs = new Set(claims.map(claim => claim.docId).filter(Boolean));
  for (const document of documents) {
    const docId = document.docId ?? document.path;
    if (!docId || knownDocs.has(docId)) continue;
    decisions.push({ docId, sectionAnchor: document.sectionAnchor ?? '__document__', action: manual.get(docId) ? 'PRESERVE' : 'NO_CHANGE', reason: manual.get(docId) ? 'Manual document has no changed claim mapping; preserve it.' : 'No changed claim maps to this document.', sourcePaths: [] });
  }
  const unknown = dependencies && dependencies.complete === false;
  let fallbackScope = 'none';
  if (unknown && changed.size) {
    fallbackScope = dependencies.fallback?.mode === 'module' ? 'module' : 'repository';
    decisions.unshift({ docId: '*', sectionAnchor: '__fallback__', action: 'FLAG_UNVERIFIED', reason: 'Dependency graph is incomplete or contains unknown relationships; widen revalidation scope conservatively.', sourcePaths: sorted(changed), risk: 'high' });
  }
  for (const path of sorted(changed)) if (!claims.some(claim => sourcePaths(claim).includes(path))) {
    decisions.push({ docId: '*', sectionAnchor: '__new-source__', action: 'NEW', reason: `Changed source path has no recorded claim mapping: ${path}.`, sourcePaths: [path], risk: 'low' });
  }
  return { schemaVersion: 1, runId, baseSnapshotId, targetSnapshotId, fallbackScope, truncated: claims.length > maxDecisions, decisions };
}

export function createContextPacket({ taskId, sourceSnapshotId, documentId = null, claims = [], snippets = [], styleProfile = null, unknowns = [], maxBytes = 64 * 1024 } = {}) {
  if (typeof taskId !== 'string' || typeof sourceSnapshotId !== 'string') throw new Error('taskId and sourceSnapshotId are required.');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 256) throw new Error('maxBytes must be at least 256.');
  const packet = { schemaVersion: 1, taskId, sourceSnapshotId, documentId, claims: clone(claims), snippets: [], styleProfile: styleProfile ? clone(styleProfile) : null, unknowns: clone(unknowns), truncated: false, bytes: 0, maxBytes };
  for (const snippet of snippets) {
    const candidate = { path: snippet.path, text: String(snippet.text ?? ''), sha256: snippet.sha256 ?? sha256(String(snippet.text ?? '')) };
    if (JSON.stringify({ ...packet, snippets: [...packet.snippets, candidate], bytes: 0 }).length > maxBytes) {
      packet.truncated = true;
      break;
    }
    packet.snippets.push(candidate);
  }
  let encoded = JSON.stringify(packet);
  if (Buffer.byteLength(encoded) > maxBytes) {
    packet.truncated = true;
    while (packet.snippets.length && Buffer.byteLength(JSON.stringify(packet)) > maxBytes) packet.snippets.pop();
    encoded = JSON.stringify(packet);
  }
  packet.bytes = Buffer.byteLength(encoded);
  return Object.freeze(packet);
}

export function createContentCache() {
  const values = new Map();
  const stats = { hits: 0, misses: 0, stale: 0, bypassed: 0 };
  const key = input => keyFor({ schemaVersion: 1, ...input });
  return {
    get(input) { const value = values.get(key(input)); if (value === undefined) stats.misses += 1; else stats.hits += 1; return value === undefined ? undefined : clone(value); },
    set(input, value) { values.set(key(input), clone(value)); return value; },
    invalidate(predicate = () => false) { for (const cacheKey of values.keys()) if (predicate(cacheKey)) { values.delete(cacheKey); stats.stale += 1; } },
    stats() { return { ...stats, entries: values.size }; },
    clear() { values.clear(); },
  };
}
