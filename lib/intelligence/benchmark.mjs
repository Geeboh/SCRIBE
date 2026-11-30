import os from 'node:os';
import process from 'node:process';

function quantile(values, q) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))];
}

export function summarizeBenchmark(input = []) {
  const runs = Array.isArray(input) ? input : input?.runs ?? [];
  const grouped = new Map();
  for (const run of runs) {
    if (!grouped.has(run.variant)) grouped.set(run.variant, []);
    grouped.get(run.variant).push(Number(run.elapsedMs));
  }
  return Object.fromEntries([...grouped.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([variant, values]) => [
    variant,
    { count: values.length, minMs: Math.min(...values), maxMs: Math.max(...values), meanMs: values.reduce((sum, value) => sum + value, 0) / values.length, p95Ms: quantile(values, 0.95) },
  ]));
}

export async function runBenchmark({ fixture = null, repeats = 3, variants = [], metadata = {} } = {}) {
  if (!Number.isSafeInteger(repeats) || repeats < 1 || repeats > 100) throw new Error('repeats must be an integer from 1 to 100.');
  if (!Array.isArray(variants) || !variants.length) throw new Error('variants must be nonempty.');
  const runs = [];
  const correctness = {};
  for (const variant of variants) {
    if (!variant || typeof variant.id !== 'string' || typeof variant.run !== 'function') throw new Error('Each benchmark variant needs an id and run function.');
    const observations = [];
    for (let repeat = 0; repeat < repeats; repeat += 1) {
      const cpuBefore = process.cpuUsage();
      const rssBefore = process.memoryUsage().rss;
      const started = performance.now();
      const output = await variant.run({ repeat, fixture });
      const elapsedMs = performance.now() - started;
      const cpu = process.cpuUsage(cpuBefore);
      const rssAfter = process.memoryUsage().rss;
      const observation = {
        variant: variant.id,
        repeat,
        elapsedMs,
        cpuUserMs: cpu.user / 1000,
        cpuSystemMs: cpu.system / 1000,
        rssDeltaBytes: rssAfter - rssBefore,
        output: output && typeof output === 'object' ? output : { value: output },
      };
      runs.push(observation);
      observations.push(observation);
    }
    const outputs = observations.map(item => item.output).filter(item => item && typeof item === 'object');
    const measured = outputs.some(item => ['claimsChecked', 'falsePositives', 'unknowns'].some(field => Number.isFinite(item[field])));
    correctness[variant.id] = measured ? {
      claimsChecked: outputs.reduce((sum, item) => sum + Number(item.claimsChecked ?? 0), 0),
      falsePositives: outputs.reduce((sum, item) => sum + Number(item.falsePositives ?? 0), 0),
      unknowns: outputs.reduce((sum, item) => sum + Number(item.unknowns ?? 0), 0),
    } : { status: 'NOT_MEASURED' };
  }
  return {
    schemaVersion: 1,
    createdUtc: new Date().toISOString(),
    fixture,
    environment: { node: process.version, platform: `${process.platform}/${process.arch}`, cpus: os.cpus().length },
    metadata,
    runs,
    variants: Object.fromEntries(Object.keys(correctness).sort().map(id => [id, { repeats, correctness: correctness[id] }])),
    summary: summarizeBenchmark(runs),
    metrics: { tokenMeasurement: 'unavailable', costMeasurement: 'unavailable', note: 'Wall, CPU and RSS are local observations. Token and cost data require a metered host source.' },
  };
}
