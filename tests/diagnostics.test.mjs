import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import {
  analyzeDiagnosticZip,
  redactEvent,
  summarizeEvents,
} from '../lib/intelligence/diagnostics.mjs';

function crc32(input) {
  let crc = 0xffffffff;
  for (const byte of input) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipFile(name, value, { method = 0 } = {}) {
  const source = Buffer.from(value);
  const compressed = method === 8 ? zlib.deflateRawSync(source) : source;
  return { name, source, compressed, method, crc: crc32(source) };
}

function zipArchive(files) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name);
    const header = Buffer.alloc(30 + name.length);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0, 6);
    header.writeUInt16LE(file.method, 8);
    header.writeUInt32LE(file.crc, 14);
    header.writeUInt32LE(file.compressed.length, 18);
    header.writeUInt32LE(file.source.length, 22);
    header.writeUInt16LE(name.length, 26);
    name.copy(header, 30);
    local.push(header, file.compressed);

    const entry = Buffer.alloc(46 + name.length);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0, 8);
    entry.writeUInt16LE(file.method, 10);
    entry.writeUInt32LE(file.crc, 16);
    entry.writeUInt32LE(file.compressed.length, 20);
    entry.writeUInt32LE(file.source.length, 24);
    entry.writeUInt16LE(name.length, 28);
    name.copy(entry, 46);
    central.push(entry);
    file.offset = offset;
    offset += header.length + file.compressed.length;
  }
  const directoryOffset = offset;
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(directoryOffset, 16);
  return Buffer.concat([...local, directory, end]);
}

function fixtureZip(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-diagnostics-'));
  const archive = path.join(root, 'support.zip');
  fs.writeFileSync(archive, zipArchive(files));
  return { root, archive };
}

const event = (overrides = {}) => ({
  schemaVersion: 1,
  timestampUtc: '2026-11-30T12:00:00.000Z',
  level: 'INFO',
  event: 'worker.start',
  runId: 'run-1',
  projectId: 'project-1',
  stage: 'worker',
  spanId: 'span-1',
  parentSpanId: null,
  durationMs: 12,
  data: {},
  ...overrides,
});

test('redactEvent removes nested secrets and absolute paths without mutating input', () => {
  const input = event({
    data: {
      token: 'secret-token',
      nested: [{ authorization: 'Bearer very-secret', stack: 'at /home/alice/project/src/app.mjs:4:2' }],
      url: 'https://user:password@example.test/api?api_key=secret-key',
    },
  });
  const redacted = redactEvent(input);
  assert.equal(input.data.token, 'secret-token');
  assert.equal(redacted.data.token, '[REDACTED]');
  assert.equal(redacted.data.nested[0].authorization, '[REDACTED]');
  assert.match(redacted.data.nested[0].stack, /\[PATH\]/);
  assert.doesNotMatch(JSON.stringify(redacted), /secret-token|very-secret|secret-key|\/home\/alice/);
});

test('analyzeDiagnosticZip reads JSONL from ZIP streams without extraction', async () => {
  const first = JSON.stringify(event({ level: 'ERROR', event: 'worker.failed', error: { code: 'E_TIMEOUT', message: 'Bearer abc123 at /tmp/private/run' } }));
  const second = JSON.stringify(event({ spanId: 'span-2', parentSpanId: 'span-1', durationMs: 30 }));
  const { root, archive } = fixtureZip([
    zipFile('logs/run.jsonl', `${first}\n${second}\n`, { method: 8 }),
    zipFile('notes.txt', 'not a log'),
  ]);
  const result = await analyzeDiagnosticZip(archive, { maxMembers: 10, maxTotalBytes: 1024 * 1024 });
  assert.equal(result.extracted, false);
  assert.equal(result.entries, 2);
  assert.equal(result.jsonlMembers, 1);
  assert.equal(result.events, 2);
  assert.equal(result.summary.byLevel.ERROR, 1);
  assert.match(result.report, /worker\.failed/);
  assert.equal(fs.readdirSync(root).includes('extracted'), false);
});

test('analyzeDiagnosticZip rejects zip slip, ratio, member and total limits', async () => {
  const cases = [
    {
      name: 'zip slip',
      files: [zipFile('../escape.jsonl', '{}\n')],
      options: {},
      message: /unsafe archive member path/i,
    },
    {
      name: 'compression ratio',
      files: [zipFile('bomb.jsonl', '0'.repeat(4096), { method: 8 })],
      options: { maxCompressionRatio: 2 },
      message: /compression ratio/i,
    },
    {
      name: 'member size',
      files: [zipFile('large.jsonl', '{}\n'.repeat(4))],
      options: { maxMemberBytes: 2 },
      message: /member/i,
    },
    {
      name: 'total size',
      files: [zipFile('one.jsonl', '{}\n'), zipFile('two.jsonl', '{}\n')],
      options: { maxTotalBytes: 4 },
      message: /total/i,
    },
  ];
  for (const item of cases) {
    const { archive } = fixtureZip(item.files);
    await assert.rejects(analyzeDiagnosticZip(archive, item.options), item.message, item.name);
  }
});

test('summarizeEvents correlates spans and groups repeated failures', () => {
  const events = [
    event({ spanId: 'root', stage: 'run', durationMs: 100 }),
    event({ level: 'ERROR', event: 'worker.failed', spanId: 'child-a', parentSpanId: 'root', error: { code: 'E_IO', message: 'cannot open /tmp/a' } }),
    event({ level: 'ERROR', event: 'worker.failed', spanId: 'child-b', parentSpanId: 'root', error: { code: 'E_IO', message: 'cannot open /tmp/b' } }),
    event({ level: 'FATAL', event: 'run.failed', spanId: 'grandchild', parentSpanId: 'child-a', error: { code: 'E_FATAL', message: 'fatal' } }),
  ];
  const summary = summarizeEvents(events);
  assert.equal(summary.totalEvents, 4);
  assert.equal(summary.correlations.parentChild.length, 3);
  assert.equal(summary.correlations.danglingParents.length, 0);
  assert.equal(summary.failureSummary.total, 3);
  assert.equal(summary.failureSummary.byCode.E_IO, 2);
  assert.ok(summary.failureSummary.chains.some(chain => chain.rootSpanId === 'root'));
});
