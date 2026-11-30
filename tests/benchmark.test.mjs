import assert from 'node:assert/strict';
import test from 'node:test';
import { runBenchmark, summarizeBenchmark } from '../lib/intelligence/benchmark.mjs';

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
