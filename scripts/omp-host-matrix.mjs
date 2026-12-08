#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(fileURLToPath(new URL('../', import.meta.url)));

function usage() {
  return 'Usage: node scripts/omp-host-matrix.mjs [--command PATH] [--extension PATH] [--output FILE] [--require-host]';
}

function parseArgs(argv) {
  const values = { command: process.env.DOCUMENTER_OMP_COMMAND || 'omp', extension: path.join(packageRoot, 'src', 'index.js'), output: null, requireHost: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--require-host') {
      values.requireHost = true;
      continue;
    }
    if (argument === '--help' || argument === '-h') return { help: true };
    if (!['--command', '--extension', '--output'].includes(argument)) throw new Error(`${usage()}\nUnknown option: ${argument}`);
    const value = argv[++index];
    if (!value || value.startsWith('--')) throw new Error(`${argument} requires a value.`);
    if (argument === '--command') values.command = value;
    if (argument === '--extension') values.extension = path.resolve(value);
    if (argument === '--output') values.output = path.resolve(value);
  }
  return values;
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 30_000, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
  const stdout = String(result.stdout || '');
  const capture = {
    args,
    status: result.status,
    signal: result.signal,
    stdout: stdout.slice(0, 16_384),
    stderr: String(result.stderr || '').slice(0, 16_384),
    error: result.error ? { code: result.error.code, message: result.error.message } : null,
    timedOut: result.error?.code === 'ETIMEDOUT',
  };
  Object.defineProperty(capture, 'hasDocumenterReport', { value: hasDocumenterReport(stdout) });
  return capture;
}

function hasDocumenterReport(stdout) {
  const lines = stdout.split(/\r?\n/).filter(line => line.trim());
  if (!lines.length) return false;
  try {
    return lines.map(line => JSON.parse(line)).some(event =>
      event?.type === 'message_start' &&
      event.message?.role === 'custom' &&
      event.message.customType === 'documenter-report' &&
      typeof event.message.content === 'string'
    );
  } catch {
    return false;
  }
}


function probe(options) {
  const version = run(options.command, ['--version']);
  const load = argv => run(options.command, [
    '--no-extensions', '--extension', options.extension, '--no-session', '--mode', 'json', '--print', argv,
  ]);
  const scribe = load('/scribe status');
  const documenter = load('/documenter status');
  const versionAvailable = version.status === 0 && !version.error && /\bomp(?:\/\d+(?:\.\d+)*|\s+v?\d+(?:\.\d+)*)\b/i.test(version.stdout);
  const usable = result => result.status === 0 && !result.error && result.hasDocumenterReport;
  const extensionLoaded = usable(scribe) && usable(documenter);
  return {
    schemaVersion: 1,
    host: process.env.SCRIBE_OMP_HOST_NAME || process.env.DOCUMENTER_OMP_HOST_NAME || options.command,
    command: options.command,
    extension: options.extension,
    version: { ...version, available: versionAvailable },
    load: { ...scribe, available: extensionLoaded, legacy: { ...documenter, available: usable(documenter) } },
    status: versionAvailable && extensionLoaded ? 'passed' : 'unavailable',
    limitations: versionAvailable && extensionLoaded
      ? []
      : ['A real OMP executable and extension load were not both available in this environment.'],
  };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const result = probe(options);
  const payload = `${JSON.stringify(result, null, 2)}\n`;
  if (options.output) {
    fs.mkdirSync(path.dirname(options.output), { recursive: true });
    fs.writeFileSync(options.output, payload, { flag: 'wx' });
  }
  process.stdout.write(payload);
  if (options.requireHost && result.status !== 'passed') process.exitCode = 2;
}

try {
  main();
} catch (error) {
  process.stderr.write(`OMP host matrix: ${error.message}\n`);
  process.exitCode = 1;
}
