import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { benchmark, main, qualifyBenchmark } from '../scripts/benchmark.mjs';
import { runBenchmark, summarizeBenchmark } from '../lib/intelligence/benchmark.mjs';

function qualificationFixture(overrides = {}) {
  const runs = [];
  for (let repeat = 1; repeat <= 5; repeat++) {
    for (const operation of ['status', 'check']) runs.push({
      operation, repeat, elapsedMs: operation === 'status' ? 20 : 30, eligibleFiles: 50, documentationPages: 1,
      linkFailures: operation === 'check' ? 100 : 0, rssDeltaBytes: 1024, resultBytes: 2048,
    });
  }
  return { fixture: { files: 50, pageLinks: 100, documentationPages: 1 }, runs, ...overrides };
}
test('benchmark qualification distinguishes passing and failing receipts', () => {
  const passing = qualifyBenchmark(qualificationFixture());
  assert.equal(passing.passed, true);
  assert.equal(passing.scope, 'benchmark-only');
  assert.equal(passing.status, 'passed');
  assert.deepEqual(passing.checks.map(check => check.id), [
    'run-shape', 'fixture-source-files', 'fixture-documentation-pages', 'fixture-broken-links', 'status-median-ms',
    'check-median-ms', 'max-rss-delta-bytes', 'max-result-bytes',
  ]);
  const wrongShape = qualifyBenchmark({
    ...qualificationFixture(),
    runs: qualificationFixture().runs.map(run => ({ ...run, repeat: 1 })).reverse(),
  });
  assert.equal(wrongShape.checks.find(check => check.id === 'run-shape').passed, false);
  const failing = qualifyBenchmark(qualificationFixture({
    runs: qualificationFixture().runs.map((run, index) => ({
      ...run,
      elapsedMs: run.operation === 'status' ? 101 : run.elapsedMs,
      linkFailures: run.operation === 'check' && index === 7 ? 99 : run.linkFailures,
      rssDeltaBytes: index === 0 ? 64 * 1024 * 1024 : run.rssDeltaBytes,
      resultBytes: index === 0 ? 1024 * 1024 : run.resultBytes,
    })),
  }));
  assert.equal(failing.passed, false);
  assert.equal(failing.status, 'failed');
  assert.deepEqual(failing.checks.filter(check => !check.passed).map(check => check.id), [
    'fixture-broken-links', 'status-median-ms', 'max-rss-delta-bytes', 'max-result-bytes',
  ]);
});

test('benchmark CLI writes compatible JSON, refuses overwrite and returns failure status', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-benchmark-test-'));
  const output = path.join(dir, 'receipt.json');
  const report = { schemaVersion: 2, fixture: { files: 50, pageLinks: 100, documentationPages: 1 }, runs: [], qualification: { passed: false, checks: [] } };
  const originalWrite = process.stdout.write;
  try {
    process.stdout.write = () => true;
    assert.equal(main(['--output', output], () => report), 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(output, 'utf8')), report);
    assert.throws(() => main(['--output', output], () => report), /EEXIST/);
    assert.throws(() => main(['--unknown'], () => report), /Usage:/);
  } finally {
    process.stdout.write = originalWrite;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('benchmark records repeated variants and correctness observations', async () => {
  const report = await runBenchmark({
    fixture: { id: 'tiny', revision: 'fixture-1' },
    repeats: 3,
    variants: [
      { id: 'native', run: async () => ({ claimsChecked: 2, falsePositives: 0 }) },
      { id: 'graph', run: async () => ({ claimsChecked: 2, falsePositives: 0 }) },
    ],
  });
  assert.equal(report.runs.length, 6);
  assert.equal(report.variants.native.repeats, 3);
  assert.equal(report.variants.graph.correctness.falsePositives, 0);
  assert.equal(report.metrics.tokenMeasurement, 'unavailable');
});

test('benchmark summary exposes observed range without fabricated speedup', () => {
  const summary = summarizeBenchmark({ runs: [{ variant: 'a', elapsedMs: 10 }, { variant: 'a', elapsedMs: 20 }, { variant: 'b', elapsedMs: 15 }] });
  assert.deepEqual(summary.a, { count: 2, minMs: 10, maxMs: 20, meanMs: 15, p95Ms: 10 });
  assert.equal(summary.b.meanMs, 15);
});
test('benchmark counts documentation pages reported in operation scope', () => {
  const report = benchmark();
  assert.equal(report.qualification.passed, true, JSON.stringify(report.qualification.checks.filter(check => !check.passed)));
  assert.ok(report.runs.filter(run => run.operation === 'check').every(run => run.documentationPages === 1));
});
