import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTelemetry, redactValue, readTelemetry } from '../lib/intelligence/telemetry.mjs';

test('telemetry emits structured redacted JSONL with spans', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-telemetry-'));
  const telemetry = createTelemetry({ root, runId: 'run-1', projectId: 'project-1' });
  const span = telemetry.startSpan('inventory', { providerId: 'native' });
  span.end({ files: 2, token: 'secret-value', url: 'https://user:pass@example.test/x' });
  const events = readTelemetry(root, 'run-1');
  assert.equal(events.length, 1);
  assert.equal(events[0].schemaVersion, 1);
  assert.equal(events[0].event, 'inventory');
  assert.equal(events[0].data.token, '[REDACTED]');
  assert.match(events[0].data.url, /REDACTED/);
});

test('redaction handles nested secrets and absolute paths', () => {
  const value = redactValue({ apiKey: 'abc', nested: { password: 'pw', path: '/home/private/project' }, ok: true });
  assert.equal(value.apiKey, '[REDACTED]');
  assert.equal(value.nested.password, '[REDACTED]');
  assert.equal(value.nested.path, '<path>');
  assert.equal(value.ok, true);
});
