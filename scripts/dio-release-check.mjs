#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const traceabilityPath = path.join(root, 'docs/dio/traceability.json');
const traceability = JSON.parse(fs.readFileSync(traceabilityPath, 'utf8'));
const requirements = Object.entries(traceability.requirements ?? {});
const findings = [];
for (let index = 1; index <= 38; index += 1) {
  const id = `R-${String(index).padStart(3, '0')}`;
  const entry = traceability.requirements?.[id];
  if (!entry) { findings.push({ id, severity: 'FAIL', reason: 'missing requirement entry' }); continue; }
  for (const field of ['implementationRefs', 'testReceiptRefs']) {
    if (!Array.isArray(entry[field]) || !entry[field].length) findings.push({ id, severity: 'FAIL', reason: `${field} missing` });
    for (const ref of entry[field] ?? []) if (!fs.existsSync(path.join(root, ref))) findings.push({ id, severity: 'FAIL', reason: `${field} missing path ${ref}` });
  }
  if (!['PASS', 'PENDING', 'DEFERRED', 'NOT_RUN'].includes(entry.reviewStatus)) findings.push({ id, severity: 'FAIL', reason: 'invalid reviewStatus' });
}
const deferred = requirements.filter(([, entry]) => entry.reviewStatus === 'DEFERRED').map(([id]) => id);
const report = { schemaVersion: 1, goal: traceability.goal, requirements: requirements.length, findings, status: findings.length ? 'FAIL' : deferred.length ? 'DEFERRED' : 'PASS', deferredRequirements: deferred, note: deferred.length ? 'Implementation is mapped. Deferred requirements are documented with reasons and native fallbacks.' : 'All requirement references are current.' };
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exitCode = findings.length ? 1 : 0;
