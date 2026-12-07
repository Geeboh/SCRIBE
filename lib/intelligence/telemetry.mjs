import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { statePath } from '../state.mjs';
const SECRET = /token|secret|password|passwd|api[-_]?key|authorization|cookie|credential/i;
const ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\/|\\\\)/;
const clone = value => JSON.parse(JSON.stringify(value));

export function redactValue(value, key = '') {
  if (SECRET.test(key)) return '[REDACTED]';
  if (typeof value === 'string') {
    if (ABSOLUTE.test(value)) return '<path>';
    return value.replace(/(https?:\/\/)([^/@\s]+):([^/@\s]+)@/gi, '$1<REDACTED>@').replace(/([?&](?:token|api[_-]?key|apikey|access[_-]?token|accesstoken|secret|password|passwd|authorization|credential|cookie|session[_-]?id|sessionid)=)[^&#\s]+/gi, '$1[REDACTED]').replace(/\b(?:authorization|auth)\s*[:=]\s*(?:Bearer|Basic)\s+[^\s,;]+/gi, '[REDACTED]').replace(/\b(?:api[_-]?key|apikey|access[_-]?token|accesstoken|token|secret|password|passwd|authorization|credential|cookie)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '[REDACTED]').replace(/(^|[\s("'=])((?:\/[^\s"'<>]+))/g, '$1[PATH]').replace(/Bearer\s+[^\s]+/gi, 'Bearer [REDACTED]');
  }
  if (Array.isArray(value)) return value.map(item => redactValue(item));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redactValue(item, name)]));
  return value;
}

function now() { return new Date().toISOString(); }
function id() { return crypto.randomUUID(); }
function fileFor(root, runId, { mutate = false } = {}) { return path.join(statePath(root, { mutate, allowIncomplete: true }), 'diagnostics', `${runId}.jsonl`); }

export function createTelemetry({ root = process.cwd(), runId = id(), projectId = null, file = null } = {}) {
  const output = file ?? fileFor(root, runId, { mutate: true });
  const emit = (event, fields = {}) => {
    const record = redactValue({ schemaVersion: 1, timestampUtc: now(), level: fields.level ?? 'INFO', event, runId, projectId, stage: fields.stage ?? event, spanId: fields.spanId ?? id(), parentSpanId: fields.parentSpanId ?? null, providerId: fields.providerId ?? null, durationMs: fields.durationMs, resource: fields.resource ?? {}, data: fields.data ?? {}, error: fields.error ?? undefined });
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.appendFileSync(output, `${JSON.stringify(record)}\n`, 'utf8');
    return record;
  };
  const startSpan = (event, fields = {}) => {
    const started = process.hrtime.bigint();
    const spanId = id();
    return { spanId, end(data = {}, error = null) { return emit(event, { ...fields, spanId, durationMs: Number(process.hrtime.bigint() - started) / 1e6, data, ...(error ? { level: 'ERROR', error: { code: error.code ?? 'ERROR', message: error.message ?? String(error), stackRedacted: true } } : {}) }); } };
  };
  return { runId, file: output, emit, startSpan };
}

export function readTelemetry(root, runId, file = null) {
  const target = file ?? fileFor(root, runId, { mutate: false });
  if (!fs.existsSync(target)) return [];
  return fs.readFileSync(target, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
}
