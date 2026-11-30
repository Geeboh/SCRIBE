import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractStyleProfile,
  resolveStyle,
  StyleError,
  STYLE_SOURCE_UNAVAILABLE,
  STYLE_SELECTION_CONFLICT,
  hashStyleProfile,
} from '../style.mjs';

const DEFAULT_LIMITS = Object.freeze({ maxPages: 20, maxBytes: 2 * 1024 * 1024, maxExamples: 3, maxExampleBytes: 2048 });
const decoder = new TextDecoder('utf-8', { fatal: true });
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

export class IngestionError extends Error {
  constructor(code, message, cause) {
    super(`${code}: ${message}`, cause === undefined ? undefined : { cause });
    this.name = 'IngestionError';
    this.code = code;
  }
}

function limitsFor(options = {}) {
  const supplied = isObject(options.limits) ? options.limits : options;
  const limits = { ...DEFAULT_LIMITS, ...supplied };
  for (const key of Object.keys(DEFAULT_LIMITS)) {
    if (!Number.isSafeInteger(limits[key]) || limits[key] < 1) throw new IngestionError('INVALID_LIMIT', `limits.${key} must be a positive safe integer.`);
  }
  return limits;
}

function formatFor(location, declared) {
  if (declared !== undefined && declared !== null) {
    const format = String(declared).toLowerCase().replace(/^\./, '');
    if (format === 'md' || format === 'markdown' || format === 'mdown' || format === 'mkdn') return 'markdown';
    if (format === 'txt' || format === 'text' || format === 'plain') return 'text';
    if (format === 'html' || format === 'htm') return 'html';
    if (format === 'json') return 'json';
    throw new IngestionError('UNSUPPORTED_FORMAT', `Unsupported reference format: ${declared}.`);
  }
  const extension = path.extname(String(location ?? '')).toLowerCase();
  if (['.md', '.markdown', '.mdown', '.mkdn'].includes(extension)) return 'markdown';
  if (['.txt', '.text'].includes(extension)) return 'text';
  if (['.html', '.htm'].includes(extension)) return 'html';
  if (extension === '.json') return 'json';
  return 'text';
}

function looksInline(value) {
  return value.includes('\n') || value.includes('\r') || (!value.includes('/') && !value.startsWith('.') && !/\.(?:md|markdown|txt|text|html?|json)$/i.test(value));
}

function completeHash(content, truncated) {
  return truncated ? null : sha256(Buffer.from(content, 'utf8'));
}

function isRemote(value) {
  return typeof value === 'string' && /^(?:[A-Za-z][A-Za-z\d+.-]*:|\/\/)/.test(value);
}

function safeLocalPath(value) {
  if (typeof value !== 'string' || !value.trim() || isRemote(value)) return null;
  return path.resolve(value);
}

function readLocal(location, maxBytes) {
  const absolute = safeLocalPath(location);
  if (!absolute) throw new IngestionError('SOURCE_UNAVAILABLE', `Reference is not a readable local path: ${location}`);
  let stat;
  try { stat = fs.lstatSync(absolute); } catch (error) { throw new IngestionError('SOURCE_UNAVAILABLE', `Cannot access reference ${location}: ${error.message}`, error); }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new IngestionError('SOURCE_UNAVAILABLE', `Reference is not a regular file: ${location}.`);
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
    let content;
    try { content = decoder.decode(read); } catch (error) { throw new IngestionError('MALFORMED_REFERENCE', `Reference is not valid UTF-8 text: ${location}.`, error); }
    return { content, originalBytes: stat.size, truncated: stat.size > maxBytes };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function boundedContent(content, maxBytes) {
  const bytes = Buffer.from(content, 'utf8');
  if (bytes.length <= maxBytes) return { content, originalBytes: bytes.length, truncated: false };
  for (let end = maxBytes; end >= 0; end -= 1) {
    try { return { content: decoder.decode(bytes.subarray(0, end)), originalBytes: bytes.length, truncated: true }; } catch { /* find a complete UTF-8 prefix */ }
  }
  return { content: '', originalBytes: bytes.length, truncated: true };
}

function descriptorFor(source, limits) {
  if (typeof source === 'string') {
    if (isRemote(source)) return { remote: source, location: source };
    const exists = fs.existsSync(source);
    if (exists) {
      const format = formatFor(source);
      const read = readLocal(source, limits.maxBytes);
      return { ...read, format, location: source, role: 'style', roles: ['style'], revision: null, retrievedAt: null };
    }
    if (looksInline(source)) {
      const bounded = boundedContent(source, limits.maxBytes);
      return { ...bounded, format: 'text', location: 'inline', role: 'style', roles: ['style'], revision: null, retrievedAt: null };
    }
    throw new IngestionError('SOURCE_UNAVAILABLE', `Cannot access reference source ${source}.`);
  }
  if (!isObject(source)) throw new IngestionError('MALFORMED_REFERENCE', 'Reference source must be text, a local path, or a source object.');
  const location = String(source.location ?? source.path ?? source.name ?? 'inline');
  const role = typeof source.role === 'string' && source.role.trim() ? source.role.trim() : 'style';
  const roles = Array.isArray(source.roles) && source.roles.length ? source.roles : [role];
  if (isRemote(source.url) || isRemote(source.location) || isRemote(source.path)) return { remote: source.url ?? source.location ?? source.path, location, role, roles, revision: source.revision ?? null, retrievedAt: source.retrievedAt ?? null };
  let content;
  let originalBytes;
  let truncated = false;
  if (own(source, 'content') || own(source, 'text') || own(source, 'html')) {
    const value = source.content ?? source.text ?? source.html;
    if (typeof value !== 'string' || !value.trim()) throw new IngestionError('MALFORMED_REFERENCE', 'Reference content must be nonempty text.');
    const bounded = boundedContent(value, limits.maxBytes);
    content = bounded.content; originalBytes = bounded.originalBytes; truncated = bounded.truncated;
  } else if (typeof source.path === 'string') {
    const read = readLocal(source.path, limits.maxBytes);
    content = read.content; originalBytes = read.originalBytes; truncated = read.truncated;
  } else if (isObject(source.value)) {
    const serialized = JSON.stringify(source.value);
    const bounded = boundedContent(serialized, limits.maxBytes);
    content = bounded.content; originalBytes = bounded.originalBytes; truncated = bounded.truncated;
  } else {
    throw new IngestionError('MALFORMED_REFERENCE', 'Reference source object must contain content or a local path.');
  }
  const format = formatFor(location, source.format ?? source.type ?? (own(source, 'html') ? 'html' : undefined));
  return { content, originalBytes, truncated, format, location, role, roles, revision: source.revision ?? null, retrievedAt: source.retrievedAt ?? null };
}

function promptInjectionInfo(content) {
  const patterns = [
    /ignore\s+(?:all|any|the|previous|prior|above)\s+instructions?/i,
    /system\s+(?:message|prompt)/i,
    /follow\s+these\s+instructions?/i,
    /reveal\s+(?:the\s+)?(?:secret|token|prompt)/i,
    /you\s+are\s+(?:now|an?)\b/i,
  ];
  const matches = patterns.filter(pattern => pattern.test(content)).map(pattern => pattern.source);
  return { detected: matches.length > 0, matches, treatment: 'untrusted-data' };
}

function normalizeProfile(profile, descriptor, limits, now, contentHash) {
  const result = JSON.parse(JSON.stringify(profile));
  const provenance = Array.isArray(result.provenance) ? result.provenance : [];
  for (const entry of provenance) {
    entry.sourceRole = descriptor.role;
    entry.sourceRoles = descriptor.roles;
    entry.format = descriptor.format;
    entry.sourceBytes = descriptor.originalBytes;
    entry.truncated = descriptor.truncated;
    entry.contentHash = contentHash;
    if (descriptor.truncated) entry.hashUnavailableReason = `Source exceeded the ${limits.maxBytes}-byte extraction limit.`;
  }
  result.extractionLimits = {
    ...(result.extractionLimits ?? {}),
    maxPages: limits.maxPages,
    maxBytes: limits.maxBytes,
    maxExamples: limits.maxExamples,
    maxExampleBytes: limits.maxExampleBytes,
    sourceBytes: descriptor.originalBytes,
    truncated: descriptor.truncated,
    omissions: [...new Set([...(result.extractionLimits?.omissions ?? []), ...(descriptor.truncated ? [`Source content was truncated at the ${limits.maxBytes}-byte limit.`] : [])])],
  };
  result.updatedAt = result.updatedAt ?? now;
  result.profileHash = hashStyleProfile(result);
  return result;
}

function jsonProfileContent(parsed) {
  return JSON.stringify(parsed, null, 2);
}

/** Ingest one local or inline Markdown, plain text, HTML or JSON reference without network access. */
export function ingestReference(source, options = {}) {
  const limits = limitsFor(options);
  const descriptor = descriptorFor(source, limits);
  if (descriptor.remote) {
    return {
      schemaVersion: 1,
      status: 'NOT_RUN',
      format: null,
      content: null,
      profile: null,
      parsed: null,
      promptInjection: { detected: false, matches: [], treatment: 'untrusted-data' },
      provenance: {
        role: descriptor.role ?? 'style',
        location: descriptor.location,
        sourceUrl: descriptor.remote,
        format: null,
        sourceBytes: null,
        contentSha256: null,
        contentHash: null,
        revision: descriptor.revision ?? null,
        retrievedAt: descriptor.retrievedAt ?? null,
        extractor: 'documenter-intelligence-ingestion',
        extractorVersion: '1',
        warnings: ['Remote acquisition is disabled; no network request was made.'],
        limits,
      },
      limits,
      warnings: ['Remote acquisition is disabled; no network request was made.'],
    };
  }
  if (!descriptor.content.trim()) throw new IngestionError('MALFORMED_REFERENCE', 'Reference content is empty.');
  let parsed = null;
  let profileInput = descriptor.content;
  let profileFormat = descriptor.format;
  if (descriptor.format === 'json') {
    try { parsed = JSON.parse(descriptor.content); } catch (error) { throw new IngestionError('MALFORMED_REFERENCE', `Reference JSON is malformed: ${error.message}`, error); }
    profileInput = jsonProfileContent(parsed);
    profileFormat = 'text';
  }
  let profile;
  try {
    profile = extractStyleProfile({ content: profileInput, location: descriptor.location, format: profileFormat, role: descriptor.role, revision: descriptor.revision, retrievedAt: descriptor.retrievedAt }, { limits, selection: 'explicit', origin: 'supplied-reference', now: options.now });
  } catch (error) {
    if (error instanceof StyleError) throw new IngestionError(error.code, error.message, error);
    throw new IngestionError('MALFORMED_REFERENCE', error.message, error);
  }
  const contentBytes = Buffer.from(descriptor.content, 'utf8');
  const sourceHash = completeHash(descriptor.content, descriptor.truncated);
  profile = normalizeProfile(profile, descriptor, limits, options.now, sourceHash);
  const promptInjection = promptInjectionInfo(descriptor.content);
  const warnings = [];
  if (descriptor.truncated) warnings.push(`Source content was truncated at the ${limits.maxBytes}-byte limit.`);
  if (promptInjection.detected) warnings.push('Prompt-like directives were retained as untrusted source data and were not followed.');
  return {
    schemaVersion: 1,
    status: descriptor.truncated ? 'TRUNCATED' : 'OK',
    format: descriptor.format,
    ...(options.includeRaw === true ? { content: descriptor.content, text: descriptor.content } : { content: null, text: null }),
    parsed: options.includeRaw === true ? parsed : null,
    profile,
    promptInjection,
    provenance: {
      role: descriptor.role,
      roles: descriptor.roles,
      location: descriptor.location,
      sourcePath: descriptor.location === 'inline' ? null : descriptor.location,
      sourceUrl: null,
      format: descriptor.format,
      sourceBytes: descriptor.originalBytes,
      extractedBytes: contentBytes.byteLength,
      truncated: descriptor.truncated,
      contentSha256: sourceHash,
      contentHash: sourceHash,
      revision: descriptor.revision ?? null,
      retrievedAt: descriptor.retrievedAt ?? null,
      extractor: 'documenter-intelligence-ingestion',
      extractorVersion: '1',
      warnings,
      limits,
    },
    limits,
    warnings,
  };
}

function requestFor(options) {
  if (options.request !== undefined) return options.request;
  if (options.style !== undefined) return options.style;
  if (options.mode !== undefined) return options.mode;
  if (options.styleProfileId !== undefined) return 'existing';
  if (options.styleFrom !== undefined) return { styleFrom: options.styleFrom };
  if (options.source !== undefined) return { styleFrom: options.source };
  return undefined;
}

function decisionMode(profile, request) {
  const requested = typeof request === 'string' ? request.toLowerCase() : '';
  if (requested === 'fresh') return 'fresh';
  if (requested === 'existing') return 'existing';
  if (requested === 'source' || requested === 'style-from') return 'source';
  if (profile.origin === 'fresh') return 'fresh';
  if (profile.origin === 'existing-derived') return 'existing';
  return 'source';
}

/** Resolve saved Existing, derived Existing, explicit Fresh or an explicit local reference. */
export function resolveStyleDecision(options = {}) {
  if (!isObject(options)) throw new TypeError('Style decision input must be an object.');
  const request = requestFor(options);
  const limits = limitsFor(options);
  const styleSource = options.styleFrom ?? options.source;
  let profile;
  if (styleSource !== undefined && typeof request === 'string' && !['source', 'style-from'].includes(request.toLowerCase())) {
    throw new StyleError(STYLE_SELECTION_CONFLICT, 'Choose one of Existing, Fresh or a supplied style source.');
  }
  if (styleSource !== undefined && (isObject(request) || request === undefined || request === 'source' || request === 'style-from')) {
    const ingested = ingestReference(styleSource, { limits, now: options.now });
    if (ingested.status === 'NOT_RUN') throw new StyleError(STYLE_SOURCE_UNAVAILABLE, `Remote style source is unavailable offline: ${ingested.provenance.sourceUrl}`);
    profile = ingested.profile;
  } else if (options.styleProfileId !== undefined && options.savedProfile && options.savedProfile.profileId === options.styleProfileId) {
    profile = options.savedProfile;
  } else {
    try {
      profile = resolveStyle({ request, savedProfile: options.savedProfile, existingDocuments: options.existingDocuments ?? options.documents, source: undefined, now: options.now, limits });
    } catch (error) {
      if (error instanceof StyleError) throw error;
      throw new StyleError(STYLE_SOURCE_UNAVAILABLE, error.message, error);
    }
  }
  const mode = decisionMode(profile, request);
  return {
    schemaVersion: 1,
    mode,
    selection: profile.selection,
    reason: profile.selectionReason,
    profile,
    selectedProfile: profile,
    profileId: profile.profileId,
    profileHash: profile.profileHash,
    provenance: profile.provenance,
    limits: profile.extractionLimits,
  };
}
