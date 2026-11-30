import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const DEFAULT_LIMITS = Object.freeze({
  maxArchiveBytes: 128 * 1024 * 1024,
  maxMembers: 1500,
  maxTotalBytes: 100 * 1024 * 1024,
  maxMemberBytes: 30 * 1024 * 1024,
  maxCompressionRatio: 200,
  maxLineBytes: 1024 * 1024,
  maxEvents: 100_000,
  maxMalformedLines: 10_000,
  maxReportBytes: 512 * 1024,
});
const SECRET_KEY = /(?:pass(?:word|phrase)?|token|secret|api[_-]?key|access[_-]?key|client[_-]?secret|authorization|credential|cookie|private[_-]?key|session[_-]?id)/i;
const SECRET_QUERY = /([?&](?:api[_-]?key|access[_-]?key|access[_-]?token|token|secret|password|passwd|authorization|auth|credential|cookie|session(?:[_-]?id)?)[=:\u003d])([^&#\s]+)/gi;
const SECRET_ASSIGNMENT = /\b((?:api[_-]?key|access[_-]?key|access[_-]?token|token|secret|password|passwd|authorization|auth|credential|cookie|session(?:[_-]?id)?))\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi;
const BEARER = /\b(?:bearer|basic)\s+[A-Za-z0-9._~+\-/=]+/gi;
const PEM = /-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g;
const NETWORK_URL = /\b(?:https?|wss?):\/\/[^\s"'<>]+/gi;
const WINDOWS_PATH = /(?<![A-Za-z0-9])(?:[A-Za-z]:[\\/][^\s"'<>]+|\\\\[^\s"'<>]+)/g;
const POSIX_PATH = /(?<![A-Za-z0-9:_-])(?:\/(?:home|Users|root|tmp|var|private|workspace|workspaces|code|opt|srv|mnt|build|app|etc|run|dev|proc|sys|usr)(?:\/[^/\s"'<>]*)?|\/(?:[^/\s"'<>]+\/)+[^/\s"'<>]*)/g;



function optionInteger(options, names, fallback, min, max) {
  for (const name of names) {
    if (options?.[name] !== undefined) {
      const value = options[name];
      if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError(`${name} must be an integer from ${min} through ${max}.`);
      return value;
    }
  }
  return fallback;
}

function optionNumber(options, names, fallback, min, max) {
  for (const name of names) {
    if (options?.[name] !== undefined) {
      const value = options[name];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new RangeError(`${name} must be a finite number from ${min} through ${max}.`);
      return value;
    }
  }
  return fallback;
}

function limitsFor(options = {}) {
  return {
    maxArchiveBytes: optionInteger(options, ['maxArchiveBytes', 'maxBytes'], DEFAULT_LIMITS.maxArchiveBytes, 1, 0xffffffff + 22),
    maxMembers: optionInteger(options, ['maxMembers', 'maxEntries'], DEFAULT_LIMITS.maxMembers, 1, 100_000),
    maxTotalBytes: optionInteger(options, ['maxTotalBytes', 'maxUncompressedBytes'], DEFAULT_LIMITS.maxTotalBytes, 1, Number.MAX_SAFE_INTEGER),
    maxMemberBytes: optionInteger(options, ['maxMemberBytes', 'maxEntryBytes'], DEFAULT_LIMITS.maxMemberBytes, 1, Number.MAX_SAFE_INTEGER),
    maxCompressionRatio: optionNumber(options, ['maxCompressionRatio', 'maxRatio'], DEFAULT_LIMITS.maxCompressionRatio, 1, 1_000_000),
    maxLineBytes: optionInteger(options, ['maxLineBytes', 'maxJsonLineBytes'], DEFAULT_LIMITS.maxLineBytes, 1, 64 * 1024 * 1024),
    maxEvents: optionInteger(options, ['maxEvents', 'maxJsonlEvents'], DEFAULT_LIMITS.maxEvents, 1, 10_000_000),
    maxMalformedLines: optionInteger(options, ['maxMalformedLines'], DEFAULT_LIMITS.maxMalformedLines, 0, 10_000_000),
    maxReportBytes: optionInteger(options, ['maxReportBytes'], DEFAULT_LIMITS.maxReportBytes, 1024, 16 * 1024 * 1024),
  };
}

function failure(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function safeMemberName(name) {
  if (!name || name.includes('\0') || name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name)) {
    throw failure('ZIP_SLIP', `Unsafe archive member path: ${redactString(name || '<empty>')}`);
  }
  const parts = name.split('/');
  if (parts.some(part => part === '..' || part === '.')) throw failure('ZIP_SLIP', `Unsafe archive member path: ${redactString(name)}`);
  if (parts.some(part => part.length === 0 && part !== parts.at(-1))) throw failure('ZIP_SLIP', `Unsafe archive member path: ${redactString(name)}`);
  return name;
}

function findEndOfCentralDirectory(bytes) {
  if (bytes.length < 22) throw failure('ZIP_INVALID', 'ZIP end-of-central-directory record is missing.');
  const start = Math.max(0, bytes.length - 22 - 0xffff);
  for (let offset = bytes.length - 22; offset >= start; offset -= 1) {
    if (bytes.readUInt32LE(offset) === EOCD) return offset;
  }
  throw failure('ZIP_INVALID', 'ZIP end-of-central-directory record is missing.');
}

function readZipEntries(bytes, limits) {
  if (bytes.length > limits.maxArchiveBytes) throw failure('ZIP_ARCHIVE_SIZE', `Archive exceeds ${limits.maxArchiveBytes}-byte limit.`);
  const endOffset = findEndOfCentralDirectory(bytes);
  const disk = bytes.readUInt16LE(endOffset + 4);
  const centralDisk = bytes.readUInt16LE(endOffset + 6);
  const diskEntries = bytes.readUInt16LE(endOffset + 8);
  const totalEntries = bytes.readUInt16LE(endOffset + 10);
  const directoryBytes = bytes.readUInt32LE(endOffset + 12);
  const directoryOffset = bytes.readUInt32LE(endOffset + 16);
  if (disk !== 0 || centralDisk !== 0 || diskEntries !== totalEntries) throw failure('ZIP_MULTIDISK', 'Multi-disk ZIP archives are not supported.');
  if (totalEntries > limits.maxMembers) throw failure('ZIP_MEMBER_COUNT', `Archive exceeds ${limits.maxMembers}-member limit.`);
  if (directoryOffset + directoryBytes > endOffset || directoryOffset > bytes.length) throw failure('ZIP_INVALID', 'ZIP central directory range is invalid.');

  const entries = [];
  let cursor = directoryOffset;
  let totalBytes = 0;
  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + 46 > endOffset || bytes.readUInt32LE(cursor) !== CENTRAL) throw failure('ZIP_INVALID', `ZIP central directory entry ${index} is invalid.`);
    const flags = bytes.readUInt16LE(cursor + 8);
    const method = bytes.readUInt16LE(cursor + 10);
    const crc = bytes.readUInt32LE(cursor + 16);
    const compressedBytes = bytes.readUInt32LE(cursor + 20);
    const uncompressedBytes = bytes.readUInt32LE(cursor + 24);
    const nameBytes = bytes.readUInt16LE(cursor + 28);
    const extraBytes = bytes.readUInt16LE(cursor + 30);
    const commentBytes = bytes.readUInt16LE(cursor + 32);
    const localOffset = bytes.readUInt32LE(cursor + 42);
    const recordBytes = 46 + nameBytes + extraBytes + commentBytes;
    if (cursor + recordBytes > endOffset) throw failure('ZIP_INVALID', `ZIP central directory entry ${index} is truncated.`);
    const name = safeMemberName(bytes.subarray(cursor + 46, cursor + 46 + nameBytes).toString('utf8'));
    if (compressedBytes === 0xffffffff || uncompressedBytes === 0xffffffff || localOffset === 0xffffffff) throw failure('ZIP64_UNSUPPORTED', 'ZIP64 archives are not supported.');
    if (flags & 0x1) throw failure('ZIP_ENCRYPTED', `Encrypted archive member is not supported: ${redactString(name)}`);
    if (method !== 0 && method !== 8) throw failure('ZIP_COMPRESSION', `Unsupported compression method ${method} for ${redactString(name)}.`);
    if (uncompressedBytes > limits.maxMemberBytes) throw failure('ZIP_MEMBER_SIZE', `Archive member exceeds ${limits.maxMemberBytes}-byte limit: ${redactString(name)}`);
    totalBytes += uncompressedBytes;
    if (totalBytes > limits.maxTotalBytes) throw failure('ZIP_TOTAL_SIZE', `Archive exceeds ${limits.maxTotalBytes}-byte total uncompressed limit.`);
    const ratio = uncompressedBytes / Math.max(1, compressedBytes);
    if (ratio > limits.maxCompressionRatio) throw failure('ZIP_COMPRESSION_RATIO', `Archive member has suspicious compression ratio: ${redactString(name)}`);
    if (localOffset + 30 > bytes.length || bytes.readUInt32LE(localOffset) !== LOCAL) throw failure('ZIP_INVALID', `ZIP local header is invalid: ${redactString(name)}`);
    const localNameBytes = bytes.readUInt16LE(localOffset + 26);
    const localExtraBytes = bytes.readUInt16LE(localOffset + 28);
    const dataOffset = localOffset + 30 + localNameBytes + localExtraBytes;
    if (dataOffset + compressedBytes > bytes.length || dataOffset + compressedBytes > directoryOffset) throw failure('ZIP_INVALID', `ZIP member data is out of range: ${redactString(name)}`);
    entries.push({ name, flags, method, crc, compressedBytes, uncompressedBytes, ratio, localOffset, dataOffset, directory: name.endsWith('/') });
    cursor += recordBytes;
  }
  return { entries, totalBytes, endOffset, directoryOffset };
}

function crc32(input) {
  let crc = 0xffffffff;
  for (const byte of input) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readEntry(bytes, entry, limits) {
  if (entry.directory) return Buffer.alloc(0);
  const compressed = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedBytes);
  let value;
  try {
    value = entry.method === 0 ? Buffer.from(compressed) : zlib.inflateRawSync(compressed, { maxOutputLength: limits.maxMemberBytes });
  } catch (error) {
    throw failure('ZIP_DEFLATE', `Cannot decompress archive member ${redactString(entry.name)}: ${error.message}`);
  }
  if (value.length !== entry.uncompressedBytes) throw failure('ZIP_SIZE_MISMATCH', `Archive member size does not match header: ${redactString(entry.name)}`);
  if (crc32(value) !== entry.crc) throw failure('ZIP_CRC', `Archive member checksum does not match header: ${redactString(entry.name)}`);
  return value;
}

function redactString(value) {
  let text = String(value);
  const urls = [];
  text = text.replace(NETWORK_URL, match => {
    let safe = match.replace(/^(\w+:\/\/)([^\s/@:]+)(?::[^\s/@]*)?@/i, '$1[REDACTED]@');
    safe = safe.replace(SECRET_QUERY, '$1[REDACTED]');
    urls.push(safe);
    return `\u0000DOCUMENTER_URL_${urls.length - 1}\u0000`;
  });
  text = text.replace(PEM, '[REDACTED]');
  text = text.replace(BEARER, '[REDACTED]');
  text = text.replace(SECRET_ASSIGNMENT, '$1=[REDACTED]');
  text = text.replace(WINDOWS_PATH, '[PATH]');
  text = text.replace(POSIX_PATH, match => {
    const trailing = match.match(/[),.;:!?\]}]+$/)?.[0] ?? '';
    return `[PATH]${trailing}`;
  });
  return text.replace(/\u0000DOCUMENTER_URL_(\d+)\u0000/g, (_, index) => urls[Number(index)]);
}

/** Return a deep redacted copy of one diagnostic event. */
export function redactEvent(value) {
  const seen = new WeakMap();
  const visit = (current, key = '') => {
    if (SECRET_KEY.test(key)) return '[REDACTED]';
    if (typeof current === 'string') return redactString(current);
    if (current === null || typeof current !== 'object') return current;
    if (seen.has(current)) return '[CYCLE]';
    if (Array.isArray(current)) {
      const output = [];
      seen.set(current, output);
      for (const item of current) output.push(visit(item));
      return output;
    }
    const output = {};
    seen.set(current, output);
    for (const [childKey, childValue] of Object.entries(current)) output[childKey] = visit(childValue, childKey);
    return output;
  };
  return visit(value);
}

function parseTimestamp(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? new Date(milliseconds).toISOString() : null;
}

function number(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function increment(map, key) {
  const normalized = String(key || 'UNKNOWN');
  map[normalized] = (map[normalized] ?? 0) + 1;
}

function median(values) {
  if (!values.length) return 0;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function eventRecord(item, index, locations) {
  if (item && typeof item === 'object' && item.event && typeof item.event === 'object' && !Array.isArray(item.event)) {
    return { value: item.event, location: item.location ?? locations?.[index] ?? null, index };
  }
  return { value: item && typeof item === 'object' ? item : {}, location: locations?.[index] ?? null, index };
}

/** Summarize redacted JSONL events, including span correlation and failure chains. */
export function summarizeEvents(events = [], options = {}) {
  if (!Array.isArray(events)) throw new TypeError('events must be an array.');
  const records = events.map((item, index) => {
    const record = eventRecord(item, index, options.locations);
    return { ...record, value: redactEvent(record.value), location: record.location ? redactString(record.location) : null };
  });
  const byLevel = {};
  const byEvent = {};
  const byStage = {};
  const byRun = {};
  const stageDurations = new Map();
  const spanEvents = new Map();
  const spanIds = new Set();
  const timestamps = [];
  const failureRecords = [];
  let durationTotalMs = 0;
  for (const record of records) {
    const value = record.value;
    const level = String(value.level ?? 'UNKNOWN').toUpperCase();
    const kind = String(value.event ?? 'UNKNOWN');
    const stage = String(value.stage ?? 'UNKNOWN');
    const run = String(value.runId ?? 'UNKNOWN');
    increment(byLevel, level);
    increment(byEvent, kind);
    increment(byStage, stage);
    increment(byRun, run);
    const timestamp = parseTimestamp(value.timestampUtc);
    if (timestamp) timestamps.push(timestamp);
    const duration = number(value.durationMs);
    if (duration !== null) {
      durationTotalMs += duration;
      if (!stageDurations.has(stage)) stageDurations.set(stage, []);
      stageDurations.get(stage).push(duration);
    }
    if (value.spanId !== undefined && value.spanId !== null && String(value.spanId)) {
      const spanId = String(value.spanId);
      spanIds.add(spanId);
      if (!spanEvents.has(spanId)) spanEvents.set(spanId, record);
    }
    const error = value.error && typeof value.error === 'object' ? value.error : null;
    if (level === 'ERROR' || level === 'FATAL' || error) failureRecords.push({ ...record, level, error: error ?? {} });
  }
  const parentChild = [];
  const danglingParents = new Set();
  for (const record of records) {
    const child = record.value;
    const childSpanId = child.spanId === undefined || child.spanId === null ? null : String(child.spanId);
    const parentSpanId = child.parentSpanId === undefined || child.parentSpanId === null ? null : String(child.parentSpanId);
    if (!parentSpanId) continue;
    if (!spanEvents.has(parentSpanId)) danglingParents.add(parentSpanId);
    if (childSpanId) parentChild.push({ parentSpanId, spanId: childSpanId, parentEventIndex: spanEvents.get(parentSpanId)?.index ?? null, childEventIndex: record.index, runId: child.runId ?? null });
  }
  const chainFor = record => {
    const chain = [];
    const visited = new Set();
    let current = record;
    while (current && !visited.has(current.index)) {
      visited.add(current.index);
      const span = current.value.spanId === undefined || current.value.spanId === null ? null : String(current.value.spanId);
      if (span) chain.push(span);
      const parent = current.value.parentSpanId === undefined || current.value.parentSpanId === null ? null : String(current.value.parentSpanId);
      current = parent ? spanEvents.get(parent) : null;
    }
    return { rootSpanId: chain.at(-1) ?? null, spanIds: chain.reverse(), eventIndexes: [...visited].reverse() };
  };
  const chainGroups = new Map();
  for (const record of failureRecords) {
    const chain = chainFor(record);
    const key = chain.rootSpanId ?? `event:${record.index}`;
    if (!chainGroups.has(key)) chainGroups.set(key, { rootSpanId: chain.rootSpanId, failures: 0, spanIds: chain.spanIds, eventIndexes: chain.eventIndexes, locations: [] });
    const group = chainGroups.get(key);
    group.failures += 1;
    if (record.location) group.locations.push(record.location);
  }
  const byCode = {};
  const byMessage = {};
  for (const record of failureRecords) {
    const code = String(record.error.code ?? 'UNKNOWN');
    const message = redactString(String(record.error.message ?? '')) || 'UNKNOWN';
    increment(byCode, code);
    increment(byMessage, message);
  }
  const repeated = Object.entries(byMessage).filter(([, count]) => count > 1).map(([message, count]) => ({ message, count })).sort((a, b) => b.count - a.count || a.message.localeCompare(b.message));
  const stages = [...stageDurations.entries()].map(([stage, values]) => ({ stage, count: values.length, totalMs: values.reduce((sum, value) => sum + value, 0), medianMs: median(values), maxMs: Math.max(...values) })).sort((a, b) => b.totalMs - a.totalMs || a.stage.localeCompare(b.stage));
  const failureSummary = {
    total: failureRecords.length,
    errors: failureRecords.filter(record => record.level === 'ERROR').length,
    fatals: failureRecords.filter(record => record.level === 'FATAL').length,
    byCode,
    byMessage,
    repeated,
    chains: [...chainGroups.values()],
    rootCauses: [...chainGroups.values()].map(group => ({ rootSpanId: group.rootSpanId, failures: group.failures, locations: group.locations })),
  };
  const summary = {
    totalEvents: records.length,
    events: records.length,
    byLevel,
    byEvent,
    byStage,
    byRun,
    timeRange: timestamps.length ? { start: timestamps.toSorted()[0], end: timestamps.toSorted().at(-1) } : null,
    durationTotalMs,
    stages,
    topStages: stages.slice(0, 15),
    spanIds: [...spanIds].sort(),
    correlations: {
      parentChild,
      danglingParents: [...danglingParents].sort(),
      spanCount: spanIds.size,
    },
    failureSummary,
    malformedLines: options.malformedLines ?? 0,
    warnings: [...(options.warnings ?? [])],
  };
  return summary;
}

function jsonlMember(name) {
  return /\.(?:jsonl|ndjson)$/i.test(name);
}

function parseJsonl(buffer, member, limits, events, locations, stats) {
  let start = 0;
  let lineNumber = 1;
  while (start <= buffer.length) {
    let end = buffer.indexOf(0x0a, start);
    if (end === -1) end = buffer.length;
    let line = buffer.subarray(start, end);
    if (line.at(-1) === 0x0d) line = line.subarray(0, line.length - 1);
    if (line.length > limits.maxLineBytes) {
      throw failure('JSONL_LINE_SIZE', `JSONL line exceeds ${limits.maxLineBytes}-byte limit in diagnostic member:${lineNumber}`);
    } else if (line.length > 0) {
      let parsed;
      try {
        parsed = JSON.parse(line.toString('utf8'));
      } catch {
        stats.malformedLines += 1;
      }
      if (parsed !== undefined) {
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) stats.malformedLines += 1;
        else if (events.length >= limits.maxEvents) throw failure('JSONL_EVENT_COUNT', `JSONL events exceed ${limits.maxEvents}-event limit.`);
        else {
          events.push(redactEvent(parsed));
          locations.push(`${member.name}:${lineNumber}`);
        }
      }
    }
    if (end === buffer.length) break;
    start = end + 1;
    lineNumber += 1;
  }
}

function reportLine(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').slice(0, 500);
}

function renderReport(archiveName, result) {
  const lines = [
    '# Documenter diagnostic ZIP analysis',
    '',
    `Archive: \`${reportLine(archiveName)}\``,
    '',
    `- Archive entries: ${result.entries}; JSONL entries: ${result.jsonlMembers}; parsed events: ${result.summary.totalEvents}`,
    `- Malformed lines: ${result.malformedLines}`,
    `- Unmatched parent spans: ${result.summary.correlations.danglingParents.length}`,
    '',
    '## Event levels',
    '',
  ];
  for (const [level, count] of Object.entries(result.summary.byLevel).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) lines.push(`- ${reportLine(level)}: ${count}`);
  lines.push('', '## Events', '');
  for (const [kind, count] of Object.entries(result.summary.byEvent).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 20)) lines.push(`- \`${reportLine(kind)}\`: ${count}`);
  lines.push('', '## Largest stages', '');
  for (const stage of result.summary.topStages) lines.push(`- \`${reportLine(stage.stage)}\`: n=${stage.count}, total=${stage.totalMs.toFixed(0)} ms, median=${stage.medianMs.toFixed(0)} ms, max=${stage.maxMs.toFixed(0)} ms`);
  lines.push('', '## Correlated failures', '');
  if (!result.summary.failureSummary.total) lines.push('No ERROR or FATAL records observed.');
  else {
    lines.push(`- Failures: ${result.summary.failureSummary.total}; errors: ${result.summary.failureSummary.errors}; fatals: ${result.summary.failureSummary.fatals}`);
    for (const [code, count] of Object.entries(result.summary.failureSummary.byCode).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) lines.push(`- \`${reportLine(code)}\`: ${count}`);
    for (const [message, count] of Object.entries(result.summary.failureSummary.byMessage).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 20)) lines.push(`- message (${count}): ${reportLine(message)}`);
    for (const chain of result.summary.failureSummary.chains.slice(0, 20)) lines.push(`- root span \`${reportLine(chain.rootSpanId ?? 'unknown')}\`: ${chain.failures} failure(s)${chain.locations.length ? ` (${chain.locations.map(reportLine).join(', ')})` : ''}`);
  }
  lines.push('', '## Interpretation', '', 'These are observed log counts, not a verified root-cause diagnosis.', 'JSONL members were read directly from ZIP entries. No archive extraction was performed.');
  let report = lines.join('\n');
  if (Buffer.byteLength(report) > result.limits.maxReportBytes) report = `${report.slice(0, result.limits.maxReportBytes - 80)}\n\n_Report truncated by analysis bound._`;
  return `${report}\n`;
}

/** Analyze bounded diagnostic JSONL members directly from a ZIP archive. */
export async function analyzeDiagnosticZip(archivePath, options = {}) {
  if (typeof archivePath !== 'string' || !archivePath.trim() || archivePath.includes('\0')) throw new TypeError('archivePath must be a nonempty path.');
  const limits = limitsFor(options);
  let info;
  try { info = fs.statSync(archivePath); } catch (error) { throw failure('ZIP_READ', `Cannot stat diagnostic archive: ${error.message}`); }
  if (!info.isFile()) throw failure('ZIP_READ', 'Diagnostic archive must be a regular file.');
  if (info.size > limits.maxArchiveBytes) throw failure('ZIP_ARCHIVE_SIZE', `Archive exceeds ${limits.maxArchiveBytes}-byte limit.`);
  let bytes;
  try { bytes = fs.readFileSync(archivePath); } catch (error) { throw failure('ZIP_READ', `Cannot read diagnostic archive: ${error.message}`); }
  const parsed = readZipEntries(bytes, limits);
  const events = [];
  const locations = [];
  const members = [];
  const stats = { malformedLines: 0 };
  for (const entry of parsed.entries) {
    members.push({ name: redactString(entry.name), directory: entry.directory, method: entry.method, compressedBytes: entry.compressedBytes, uncompressedBytes: entry.uncompressedBytes, compressionRatio: entry.ratio });
    if (!jsonlMember(entry.name) || entry.directory) continue;
    const value = readEntry(bytes, entry, limits);
    parseJsonl(value, entry, limits, events, locations, stats);
    if (stats.malformedLines > limits.maxMalformedLines) throw failure('JSONL_MALFORMED', `JSONL malformed lines exceed ${limits.maxMalformedLines}-line limit.`);
  }
  const summary = summarizeEvents(events, { locations, malformedLines: stats.malformedLines });
  const result = {
    schemaVersion: 1,
    archive: path.basename(archivePath),
    archivePath: options.includePath ? path.resolve(archivePath) : undefined,
    extracted: false,
    entries: parsed.entries.length,
    jsonlMembers: parsed.entries.filter(entry => jsonlMember(entry.name) && !entry.directory).length,
    events: events.length,
    malformedLines: stats.malformedLines,
    members,
    eventLocations: locations.map(location => redactString(location)),
    eventData: events,
    summary,
    limits,
    warnings: [],
  };
  result.report = renderReport(result.archive, result);
  delete result.eventData;
  delete result.archivePath;
  return result;
}

export { DEFAULT_LIMITS as DIAGNOSTIC_LIMITS };
