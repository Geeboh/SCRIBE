#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { runBenchmark } from '../lib/intelligence/benchmark.mjs';
import { runDioOperation } from '../lib/intelligence/runtime.mjs';

const args = process.argv.slice(2);
const rootArg = args.indexOf('--root');
const outputArg = args.indexOf('--output');
const root = rootArg >= 0 ? path.resolve(args[rootArg + 1]) : process.cwd();
const output = outputArg >= 0 ? path.resolve(args[outputArg + 1]) : null;
const report = await runBenchmark({
  fixture: { root: root, revision: null },
  repeats: 3,
  metadata: { command: 'scripts/dio-benchmark.mjs', providerModes: ['native', 'auto'] },
  variants: [
    { id: 'native', run: async () => { await runDioOperation(root, { operation: 'probe', provider: 'native' }); return { correctness: 'NOT_MEASURED' }; } },
    { id: 'auto', run: async () => { await runDioOperation(root, { operation: 'probe', provider: 'auto' }); return { correctness: 'NOT_MEASURED' }; } },
  ],
});
const serialized = `${JSON.stringify(report, null, 2)}\n`;
if (output) { fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, serialized, { flag: 'wx' }); }
process.stdout.write(serialized);
