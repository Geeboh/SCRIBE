#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readUsageStats } from '../lib/token-usage.mjs';
import { performance } from 'node:perf_hooks';
import { runOperation } from '../lib/engine.mjs';

function write(root, rel, content) {
  const target = path.join(root, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

const PROFILE = Object.freeze({
  id: 'benchmark-qualification-v1',
  fixture: { files: 50, pageLinks: 100, documentationPages: 1 },
  repetitions: 5,
  operations: ['status', 'check'],
  thresholds: { statusMedianMs: 100, checkMedianMs: 150, maxRssDeltaBytes: 64 * 1024 * 1024, maxResultBytes: 1024 * 1024 },
});

export function benchmark({ files = PROFILE.fixture.files, pageLinks = PROFILE.fixture.pageLinks, repeats = PROFILE.repetitions } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-benchmark-'));
  try {
    for (let index = 0; index < files; index++) write(root, `src/module-${index}.js`, `export const value${index} = ${index};\n`);
    const links = Array.from({ length: pageLinks }, (_, index) => `[Missing ${index}](missing-${index}.md)`).join('\n');
    write(root, 'docs/documenter/guide.md', `# Guide\n\n${links}\n`);
    const runs = [];
    for (let repeat = 0; repeat < repeats; repeat++) {
      for (const operation of PROFILE.operations) {
        const started = performance.now();
        const cpuBefore = process.resourceUsage();
        const rssBefore = process.memoryUsage().rss;
        const result = runOperation(operation, { root });
        const cpuAfter = process.resourceUsage();
        const rssAfter = process.memoryUsage().rss;
        runs.push({ operation, repeat: repeat + 1, elapsedMs: Math.round((performance.now() - started) * 1000) / 1000, userCpuMicros: cpuAfter.userCPUTime - cpuBefore.userCPUTime, systemCpuMicros: cpuAfter.systemCPUTime - cpuBefore.systemCPUTime, rssDeltaBytes: rssAfter - rssBefore, eligibleFiles: result.scope?.eligibleFiles ?? result.inventory?.eligible ?? result.scope?.eligible ?? 0, documentationPages: result.scope?.documentationPages ?? result.inventory?.documents?.filter(document => document.eligible).length ?? result.documents?.filter(document => document.eligible).length ?? 0, linkFailures: result.links?.totalFailures ?? result.links?.failures?.length ?? 0, resultBytes: Buffer.byteLength(JSON.stringify(result)) });
      }
    }
    const tokenUsage = readUsageStats({ root: process.cwd() });
    const report = { schemaVersion: 2, runtime: process.version, platform: `${process.platform}/${process.arch}`, fixture: { ...PROFILE.fixture, files, pageLinks }, runs, tokenUsage, tokenMeasurement: tokenUsage.tokenMeasurement, note: 'Controlled local wall-time, CPU-time, RSS, and native usage-ledger observation. It is not a universal speedup or capacity claim.' };
    report.qualification = qualifyBenchmark(report);
    return report;
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
};

export function qualifyBenchmark(report) {
  const runs = report.runs;
  const status = runs.filter(run => run.operation === 'status');
  const check = runs.filter(run => run.operation === 'check');
  const expectedRuns = Array.from({ length: PROFILE.repetitions }, (_, repeat) => PROFILE.operations.map(operation => ({ operation, repeat: repeat + 1 }))).flat();
  const row = (id, observed, expected, passed) => ({ id, passed, observed, expected });
  const checks = [
    row('run-shape', runs.map(({ operation, repeat }) => ({ operation, repeat })), expectedRuns, runs.length === expectedRuns.length && runs.every((run, index) => Number.isInteger(run.repeat) && run.operation === expectedRuns[index].operation && run.repeat === expectedRuns[index].repeat)),
    row('fixture-source-files', report.fixture.files, PROFILE.fixture.files, report.fixture.files === PROFILE.fixture.files && runs.every(run => run.eligibleFiles === PROFILE.fixture.files)),
    row('fixture-documentation-pages', report.fixture.documentationPages, PROFILE.fixture.documentationPages, report.fixture.documentationPages === PROFILE.fixture.documentationPages && runs.every(run => run.operation !== 'check' || run.documentationPages === PROFILE.fixture.documentationPages)),
    row('fixture-broken-links', report.fixture.pageLinks, PROFILE.fixture.pageLinks, report.fixture.pageLinks === PROFILE.fixture.pageLinks && check.length === PROFILE.repetitions && check.every(run => run.linkFailures === PROFILE.fixture.pageLinks)),
    row('status-median-ms', status.length ? median(status.map(run => run.elapsedMs)) : null, `< ${PROFILE.thresholds.statusMedianMs}`, status.length === PROFILE.repetitions && median(status.map(run => run.elapsedMs)) < PROFILE.thresholds.statusMedianMs),
    row('check-median-ms', check.length ? median(check.map(run => run.elapsedMs)) : null, `< ${PROFILE.thresholds.checkMedianMs}`, check.length === PROFILE.repetitions && median(check.map(run => run.elapsedMs)) < PROFILE.thresholds.checkMedianMs),
    row('max-rss-delta-bytes', runs.length ? Math.max(...runs.map(run => run.rssDeltaBytes)) : null, `< ${PROFILE.thresholds.maxRssDeltaBytes}`, runs.length === expectedRuns.length && Math.max(...runs.map(run => run.rssDeltaBytes)) < PROFILE.thresholds.maxRssDeltaBytes),
    row('max-result-bytes', runs.length ? Math.max(...runs.map(run => run.resultBytes)) : null, `< ${PROFILE.thresholds.maxResultBytes}`, runs.length === expectedRuns.length && Math.max(...runs.map(run => run.resultBytes)) < PROFILE.thresholds.maxResultBytes),
  ];
  const passed = checks.every(check => check.passed);
  const summary = {
    statusMedianMs: status.length ? median(status.map(run => run.elapsedMs)) : null,
    checkMedianMs: check.length ? median(check.map(run => run.elapsedMs)) : null,
    maxRssDeltaBytes: runs.length ? Math.max(...runs.map(run => run.rssDeltaBytes)) : null,
    maxResultBytes: runs.length ? Math.max(...runs.map(run => run.resultBytes)) : null,
  };
  return { schemaVersion: 1, id: PROFILE.id, status: passed ? 'passed' : 'failed', passed, profile: PROFILE, checks, summary, scope: 'benchmark-only' };
}

export function main(argv = process.argv.slice(2), runBenchmark = benchmark) {
  let output;
  if (argv.length) {
    if (argv.length !== 2 || argv[0] !== '--output' || !argv[1]) throw new Error('Usage: benchmark.mjs [--output <path>]');
    output = path.resolve(argv[1]);
  }
  const report = runBenchmark();
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  if (output) fs.writeFileSync(output, serialized, { encoding: 'utf8', flag: 'wx' });
  process.stdout.write(serialized);
  return report.qualification.passed ? 0 : 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  try { process.exitCode = main(); }
  catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
