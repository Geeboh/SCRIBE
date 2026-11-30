import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_LIMITS = Object.freeze({ maxDocuments: 200, maxDocumentBytes: 16 * 1024 * 1024, maxLinks: 5000, maxClaims: 5000 });
const BROAD_CLAIM = /\b(always|never|every|all|none|nothing|guaranteed|unconditionally|100\s*%|100\s*percent)\b/i;
const HIGH_GRADE_EVIDENCE = new Set(['SOURCE_DIRECT', 'CONFIG_DIRECT', 'TEST_OBSERVED', 'RUNTIME_OBSERVED', 'implementation', 'configuration', 'execution']);
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

function limitsFor(value) {
  const supplied = isObject(value?.limits) ? value.limits : {};
  const limits = { ...DEFAULT_LIMITS, ...supplied };
  for (const key of Object.keys(DEFAULT_LIMITS)) {
    if (!Number.isSafeInteger(limits[key]) || limits[key] < 1) throw new TypeError(`limits.${key} must be a positive safe integer.`);
  }
  return limits;
}

function boundedText(value, maxBytes) {
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length <= maxBytes) return { text: value, bytes: bytes.length, truncated: false };
  for (let end = maxBytes; end >= 0; end -= 1) {
    try { return { text: decoder.decode(bytes.subarray(0, end)), bytes: bytes.length, truncated: true }; } catch { /* find a complete UTF-8 prefix */ }
  }
  return { text: '', bytes: bytes.length, truncated: true };
}

function safeRelative(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const normalized = value.replaceAll('\\', '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized)) return null;
  const clean = path.posix.normalize(normalized);
  if (clean === '..' || clean.startsWith('../')) return null;
  return clean === '.' ? null : clean;
}

function readDocument(root, relativePath, maxBytes) {
  if (!root || !relativePath) return null;
  const safe = safeRelative(relativePath);
  if (!safe) return null;
  const absolute = path.resolve(root, ...safe.split('/'));
  const base = path.resolve(root);
  const relation = path.relative(base, absolute);
  if (relation === '..' || relation.startsWith(`..${path.sep}`) || path.isAbsolute(relation)) return null;
  let realBase;
  let realFile;
  try {
    realBase = fs.realpathSync(base);
    realFile = fs.realpathSync(absolute);
  } catch {
    return null;
  }
  const realRelation = path.relative(realBase, realFile);
  if (realRelation === '..' || realRelation.startsWith(`..${path.sep}`) || path.isAbsolute(realRelation)) return null;
  let stat;
  try { stat = fs.lstatSync(absolute); } catch { return null; }
  if (!stat.isFile() || stat.isSymbolicLink()) return null;
  let fd;
  try {
    fd = fs.openSync(absolute, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const bytes = Buffer.alloc(Math.min(stat.size, maxBytes));
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) break;
      offset += count;
    }
    const read = bytes.subarray(0, offset);
    return { content: decoder.decode(read), bytes: stat.size, truncated: stat.size > maxBytes };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
function documentInputs(input) {
  if (!isObject(input)) throw new TypeError('Documentation input must be an object or document array.');
  if (Array.isArray(input.documents)) return { documents: input.documents, claims: input.claims ?? [] };
  if (isObject(input.documents)) return { documents: Object.entries(input.documents).map(([path, content]) => ({ path, content })), claims: input.claims ?? [] };
  if (Array.isArray(input.pages)) return { documents: input.pages, claims: input.claims ?? [] };
  if (isObject(input.pages)) return { documents: Object.entries(input.pages).map(([path, content]) => ({ path, content })), claims: input.claims ?? [] };
  if (own(input, 'content') || own(input, 'text') || own(input, 'path')) return { documents: [input], claims: input.claims ?? [] };
  return { documents: [], claims: input.claims ?? [] };
}

function normalizeDocument(entry, index, root, limits) {
  if (typeof entry === 'string') entry = { path: entry };
  if (!isObject(entry)) return { path: `document-${index + 1}.md`, content: '', invalid: 'Document must be an object or path.' };
  const rawPath = entry.path ?? entry.relativePath ?? entry.location ?? `document-${index + 1}.md`;
  const relativePath = safeRelative(String(rawPath)) ?? String(rawPath);
  let content = entry.content ?? entry.text ?? entry.body;
  let bytes = typeof content === 'string' ? encoder.encode(content).byteLength : 0;
  let truncated = false;
  if (typeof content !== 'string' && entry.path) {
    const read = readDocument(root, relativePath, limits.maxDocumentBytes);
    if (read) { content = read.content; bytes = read.bytes; truncated = read.truncated; }
  }
  if (typeof content !== 'string') return { path: relativePath, content: '', invalid: 'Document content is not available.' };
  const bounded = boundedText(content, limits.maxDocumentBytes);
  return {
    path: relativePath,
    content: bounded.text,
    bytes: Math.max(bytes, bounded.bytes),
    truncated: truncated || bounded.truncated,
    format: entry.format ?? entry.type ?? (path.posix.extname(relativePath).slice(1).toLowerCase() || 'markdown'),
    claims: Array.isArray(entry.claims) ? entry.claims : [],
  };
}

function maskMarkdownCode(content) {
  const output = [];
  let fence = null;
  for (const line of content.split(/\r?\n/)) {
    const opener = line.match(/^\s*(`{3,}|~{3,})/);
    if (!fence && opener) { fence = { char: opener[1][0], length: opener[1].length }; output.push(''); continue; }
    if (fence && line.trim().length >= fence.length && [...line.trim()].every(char => char === fence.char)) { fence = null; output.push(''); continue; }
    if (fence) { output.push(''); continue; }
    output.push(line.replace(/`+[^`\n]*`+/g, match => ' '.repeat(match.length)));
  }
  return output.join('\n');
}

function slug(value) {
  return value
    .replace(/<[^>]*>/g, '')
    .replace(/[*_~`]/g, '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_ -]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

function markdownAnchors(content) {
  const anchors = new Set();
  const counts = new Map();
  const issues = [];
  const add = (value, explicit = false) => {
    const id = String(value ?? '').trim();
    if (!id) return;
    if (explicit) {
      if (anchors.has(id)) issues.push({ code: 'DUPLICATE_ANCHOR', anchor: id });
      anchors.add(id);
      return;
    }
    const count = counts.get(id) ?? 0;
    counts.set(id, count + 1);
    const candidate = count ? `${id}-${count}` : id;
    anchors.add(candidate);
  };
  let fence = null;
  for (const line of content.split(/\r?\n/)) {
    const opener = line.match(/^\s*(`{3,}|~{3,})/);
    if (!fence && opener) { fence = { char: opener[1][0], length: opener[1].length }; continue; }
    if (fence && line.trim().length >= fence.length && [...line.trim()].every(char => char === fence.char)) { fence = null; continue; }
    if (fence) continue;
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*$/);
    if (heading) {
      let title = heading[2].replace(/\s+#+\s*$/, '').trim();
      const explicit = title.match(/\s*\{#([A-Za-z][\w:.-]*)\}\s*$/);
      if (explicit) { title = title.slice(0, explicit.index).trim(); add(explicit[1], true); }
      const id = slug(title);
      if (id) add(id);
    }
    for (const match of line.matchAll(/<[a-z][^>]*\b(?:id|name)=["']([^"']+)["'][^>]*>/gi)) add(match[1], true);
  }
  return { anchors: [...anchors], issues };
}

function markdownLinks(content) {
  const masked = maskMarkdownCode(content);
  const links = [];
  const inline = /!?\[([^\]\n]*(?:\\.[^\]\n]*)*)\]\(\s*(<[^>\n]*>|(?:\\.|[^\s)])+?)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)]*\)))?\s*\)/g;
  for (const match of masked.matchAll(inline)) links.push({ label: match[1], target: match[2], kind: match[0].startsWith('!') ? 'image' : 'link' });
  const definitions = new Map();
  for (const match of masked.matchAll(/^\s{0,3}\[([^\]\n]+)\]:\s*(<[^>\n]+>|\S+)/gm)) definitions.set(match[1].trim().toLowerCase(), match[2]);
  for (const match of masked.matchAll(/!?\[([^\]\n]+)\]\[([^\]\n]*)\]/g)) {
    const key = (match[2] || match[1]).trim().toLowerCase();
    const target = definitions.get(key);
    if (target) links.push({ label: match[1], target, kind: match[0].startsWith('!') ? 'image' : 'link', reference: key });
  }
  return links;
}

function unescapeTarget(value) {
  return value.trim().replace(/^<|>$/g, '').replace(/\\([\\`*{}\[\]()#+.!_>~-])/g, '$1');
}

function isRemoteTarget(value) {
  return /^(?:[A-Za-z][A-Za-z\d+.-]*:|\/\/)/.test(value);
}

function resolveLink(link, sourcePath, documents, root = null) {
  const target = unescapeTarget(link.target);
  if (isRemoteTarget(target)) return { ...link, target, kind: 'remote', status: 'NOT_RUN', reason: 'Remote link checking is disabled in offline validation.' };
  if (target.startsWith('/')) return { ...link, target, kind: 'local', status: 'NOT_RUN', reason: 'Site-root links require a configured renderer or site root.' };
  const hashIndex = target.indexOf('#');
  const queryIndex = target.indexOf('?');
  const cut = [hashIndex, queryIndex].filter(index => index >= 0).sort((a, b) => a - b)[0] ?? target.length;
  let targetPath = target.slice(0, cut);
  let fragment = hashIndex >= 0 ? target.slice(hashIndex + 1, queryIndex >= 0 && queryIndex > hashIndex ? queryIndex : target.length) : '';
  try {
    targetPath = decodeURIComponent(targetPath);
    fragment = decodeURIComponent(fragment);
  } catch {
    return { ...link, target, kind: 'local', status: 'BROKEN', reason: 'Invalid URL escaping.' };
  }
  const resolved = targetPath ? path.posix.normalize(path.posix.join(path.posix.dirname(sourcePath), targetPath)) : sourcePath;
  if (resolved === '..' || resolved.startsWith('../')) return { ...link, target, kind: 'local', status: 'BROKEN', reason: 'Local link escapes the documentation root.' };
  const destination = documents.get(resolved);
  if (!destination && root) {
    try {
      const absolute = path.resolve(root, ...resolved.split('/'));
      const stat = fs.lstatSync(absolute);
      const realRoot = fs.realpathSync(root);
      const realFile = fs.realpathSync(absolute);
      const relation = path.relative(realRoot, realFile);
      if (stat.isFile() && !stat.isSymbolicLink() && relation !== '..' && !relation.startsWith(`..${path.sep}`) && !path.isAbsolute(relation)) return { ...link, target, kind: 'asset', status: fragment ? 'NOT_RUN' : 'OK', path: resolved, fragment, reason: fragment ? 'Asset anchors are not inspected.' : undefined };
    } catch {}
  }
  if (!destination) return { ...link, target, kind: 'local', status: 'BROKEN', path: resolved, fragment, reason: 'Target does not exist in the repository or inspected document set.' };
  if (fragment && !destination.anchors.includes(fragment)) return { ...link, target, kind: 'local', status: 'BROKEN', path: resolved, fragment, reason: 'Target anchor does not exist.' };
  return { ...link, target, kind: 'local', status: 'OK', path: resolved, fragment };
}

function claimStatus(value) {
  const normalized = String(value ?? '').toUpperCase().replaceAll('-', '_');
  if (['SUPPORTED', 'VERIFIED', 'PASS', 'DOCUMENTED'].includes(normalized)) return 'VERIFIED';
  if (['INFERENCE', 'INFERRED'].includes(normalized)) return 'INFERRED';
  if (['STALE', 'CONTRADICTED', 'EXEMPT', 'UNVERIFIED', 'UNKNOWN'].includes(normalized)) return normalized;
  return value ? 'UNVERIFIED' : 'UNKNOWN';
}

function evidenceIsHighGrade(evidence) {
  return Array.isArray(evidence) && evidence.some(item => {
    if (!isObject(item)) return false;
    if (item.verified === true || item.status === 'VERIFIED') return true;
    return HIGH_GRADE_EVIDENCE.has(item.kind) || HIGH_GRADE_EVIDENCE.has(item.class);
  });
}

function normalizeClaims(inputClaims, documents, scanClaims) {
  const claims = [];
  const seen = new Set();
  for (const item of inputClaims) {
    if (!isObject(item)) continue;
    const text = String(item.text ?? item.claimText ?? '').trim();
    if (!text) continue;
    const id = String(item.id ?? `claim-${claims.length + 1}`);
    const claim = { ...item, id, text, status: claimStatus(item.status), evidence: Array.isArray(item.evidence) ? item.evidence : [] };
    claims.push(claim); seen.add(text);
  }
  if (!scanClaims) return claims;
  for (const document of documents) {
    const masked = maskMarkdownCode(document.content);
    masked.split(/\r?\n/).forEach((line, index) => {
      const text = line.replace(/^\s{0,3}#{1,6}\s+/, '').trim();
      if (!text || !BROAD_CLAIM.test(text) || seen.has(text)) return;
      const id = `${document.path}#claim-${index + 1}`;
      claims.push({ id, document: document.path, text, status: 'UNVERIFIED', evidence: [], detected: 'broad-language' });
      seen.add(text);
    });
  }
  return claims;
}

/** Validate Markdown structure, local navigation, claims and bounded offline link state. */
export function validateDocumentation(input, options = {}) {
  const limits = limitsFor(input);
  const supplied = documentInputs(input);
  const root = options.root ?? input.root;
  const entries = supplied.documents.slice(0, limits.maxDocuments).map((entry, index) => normalizeDocument(entry, index, root, limits));
  const issues = [];
  const documents = [];
  const byPath = new Map();
  for (const document of entries) {
    if (document.invalid) { issues.push({ code: 'INVALID_DOCUMENT', severity: 'error', path: document.path, message: document.invalid }); continue; }
    if (!document.path || !safeRelative(document.path)) { issues.push({ code: 'INVALID_DOCUMENT_PATH', severity: 'error', path: document.path, message: 'Document path must be repository-relative.' }); continue; }
    const anchors = markdownAnchors(document.content);
    const item = { path: document.path, format: document.format, bytes: document.bytes, truncated: document.truncated, anchors: anchors.anchors, issues: [...anchors.issues] };
    documents.push(item); byPath.set(document.path, item);
    for (const issue of anchors.issues) issues.push({ ...issue, severity: 'warning', path: document.path });
    if (document.truncated) issues.push({ code: 'DOCUMENT_TRUNCATED', severity: 'warning', path: document.path, message: 'Document exceeded the configured inspection limit.' });
  }
  if (supplied.documents.length > limits.maxDocuments) issues.push({ code: 'DOCUMENT_LIMIT', severity: 'warning', message: 'Document inspection was bounded by maxDocuments.' });
  const links = [];
  for (const document of documents) {
    for (const raw of markdownLinks(entries.find(entry => entry.path === document.path)?.content ?? '')) {
      if (links.length >= limits.maxLinks) break;
      const link = resolveLink(raw, document.path, byPath, root);
      const result = { source: document.path, ...link };
      links.push(result);
      if (result.status === 'BROKEN') issues.push({ code: 'BROKEN_LOCAL_LINK', severity: 'error', source: document.path, target: result.target, message: result.reason });
      if (result.status === 'NOT_RUN') issues.push({ code: result.kind === 'remote' ? 'REMOTE_LINK_NOT_RUN' : 'SITE_ROOT_LINK_NOT_RUN', severity: 'info', source: document.path, target: result.target, message: result.reason });
    }
  }
  if (links.length >= limits.maxLinks) issues.push({ code: 'LINK_LIMIT', severity: 'warning', message: 'Link inspection was bounded by maxLinks.' });
  const explicitClaims = [...(Array.isArray(supplied.claims) ? supplied.claims : []), ...entries.flatMap(document => document.claims ?? [])];
  const claims = normalizeClaims(explicitClaims, entries, options.scanClaims ?? true);
  for (const claim of claims) {
    if (claim.status === 'EXEMPT') continue;
    const broad = BROAD_CLAIM.test(claim.text);
    const verified = claim.status === 'VERIFIED';
    if (broad && !evidenceIsHighGrade(claim.evidence)) {
      if (verified) {
        claim.status = 'UNVERIFIED';
        issues.push({ code: 'UNSUPPORTED_BROAD_CLAIM', severity: 'error', claimId: claim.id, message: 'Broad behavioural claims need high-grade source or observed evidence.' });
      } else {
        issues.push({ code: 'UNSUPPORTED_BROAD_CLAIM', severity: 'warning', claimId: claim.id, message: 'Broad behavioural language remains visibly unverified.' });
      }
    }
    if (verified && claim.evidence.length === 0) {
      claim.status = 'UNVERIFIED';
      issues.push({ code: 'CLAIM_WITHOUT_EVIDENCE', severity: 'error', claimId: claim.id, message: 'Verified claims need linked evidence or an unverified status.' });
    }
  }
  const errors = issues.filter(issue => issue.severity === 'error');
  const notRun = links.filter(link => link.status === 'NOT_RUN');
  return {
    schemaVersion: 1,
    status: errors.length ? 'FAIL' : notRun.length ? 'PASS_WITH_GAPS' : 'PASS',
    ok: errors.length === 0,
    valid: errors.length === 0,
    documents,
    links,
    claims,
    issues,
    diagnostics: issues,
    errors,
    notRun,
    limits,
  };
}

function coverageStatus(item) {
  if (item.excluded === true || item.notApplicable === true) return 'EXCLUDED';
  const value = String(item.status ?? item.state ?? '').toUpperCase().replaceAll('-', '_');
  if (['EXCLUDED', 'EXEMPT', 'NOT_APPLICABLE', 'N_A'].includes(value)) return 'EXCLUDED';
  if (item.verified === true || item.documented === true || item.covered === true) return 'VERIFIED';
  if (['VERIFIED', 'SUPPORTED', 'DOCUMENTED', 'COMPLETE', 'PASS', 'OK'].includes(value)) return 'VERIFIED';
  if (['INFERRED', 'INFERENCE'].includes(value)) return 'INFERRED';
  if (['UNKNOWN', 'UNVERIFIED', 'STALE', 'CONTRADICTED', 'MISSING', 'FAIL', 'ERROR'].includes(value)) return value;
  return 'UNKNOWN';
}

/** Calculate category-aware documentation coverage without hiding exclusions. */
export function calculateCoverage(input = {}) {
  if (!isObject(input)) throw new TypeError('Coverage input must be an object.');
  let rawItems = input.requiredItems ?? input.items ?? input.surfaces ?? input.requirements ?? [];
  if (isObject(rawItems)) rawItems = Object.entries(rawItems).flatMap(([category, values]) => (Array.isArray(values) ? values : [values]).map(value => isObject(value) ? { ...value, category: value.category ?? category } : { id: String(value), category }));
  if (!Array.isArray(rawItems)) throw new TypeError('Coverage requiredItems must be an array or category map.');
  const explicitExclusions = Array.isArray(input.exclusions) ? input.exclusions : [];
  const exclusionById = new Map(explicitExclusions.map(value => {
    const item = isObject(value) ? value : { id: String(value), reason: 'Explicitly excluded from this scope.' };
    return [String(item.id ?? item.path ?? item.name), item];
  }));
  const byId = new Map();
  for (let index = 0; index < rawItems.length; index += 1) {
    const raw = isObject(rawItems[index]) ? rawItems[index] : { id: String(rawItems[index]) };
    const id = String(raw.id ?? raw.path ?? raw.name ?? `item-${index + 1}`);
    const item = { ...raw, id, category: String(raw.category ?? raw.kind ?? 'uncategorized'), status: coverageStatus(raw) };
    if (exclusionById.has(id)) { item.status = 'EXCLUDED'; item.exclusionReason = exclusionById.get(id).reason ?? 'Explicitly excluded from this scope.'; }
    if (byId.has(id)) {
      const previous = byId.get(id);
      if (previous.status !== 'VERIFIED' && item.status === 'VERIFIED') byId.set(id, item);
      continue;
    }
    byId.set(id, item);
  }
  const exclusions = [];
  const categories = new Map();
  const ensureCategory = category => {
    if (!categories.has(category)) categories.set(category, { numerator: 0, denominator: 0, excluded: 0, inferred: 0, unknown: 0, covered: [], uncovered: [], exclusions: [] });
    return categories.get(category);
  };
  const numeratorIds = [];
  const denominatorIds = [];
  const inferred = [];
  const unknown = [];
  const excluded = [];
  for (const item of byId.values()) {
    const category = ensureCategory(item.category);
    if (item.status === 'EXCLUDED') {
      const exclusion = { id: item.id, category: item.category, reason: item.exclusionReason ?? 'Excluded from the declared scope.', source: item };
      exclusions.push(exclusion); excluded.push(item.id); category.excluded += 1; category.exclusions.push(exclusion); continue;
    }
    category.denominator += 1; denominatorIds.push(item.id);
    if (item.status === 'VERIFIED') { category.numerator += 1; category.covered.push(item.id); numeratorIds.push(item.id); }
    else if (item.status === 'INFERRED') { category.inferred += 1; category.uncovered.push(item.id); inferred.push(item.id); }
    else { category.unknown += 1; category.uncovered.push(item.id); unknown.push(item.id); }
  }
  for (const [id, item] of exclusionById) {
    if (!byId.has(id)) {
      const categoryName = String(item.category ?? 'uncategorized');
      const category = ensureCategory(categoryName);
      const exclusion = { id, category: categoryName, reason: item.reason ?? 'Explicitly excluded from the declared scope.', source: item };
      exclusions.push(exclusion); excluded.push(id); category.excluded += 1; category.exclusions.push(exclusion);
    }
  }
  const percentage = (numerator, denominator) => denominator ? Math.round((numerator * 10000) / denominator) / 100 : null;
  const byCategory = Object.fromEntries([...categories.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([category, value]) => [category, { ...value, percentage: percentage(value.numerator, value.denominator), percent: percentage(value.numerator, value.denominator) }]));
  return {
    schemaVersion: 1,
    numerator: numeratorIds.length,
    denominator: denominatorIds.length,
    percentage: percentage(numeratorIds.length, denominatorIds.length),
    percent: percentage(numeratorIds.length, denominatorIds.length),
    covered: numeratorIds,
    uncovered: [...inferred, ...unknown],
    inferred,
    unknown,
    excluded,
    exclusions,
    byCategory,
    meaning: 'Numerator counts verified documented required surfaces. Exclusions remain visible and are not added to the denominator.',
  };
}
