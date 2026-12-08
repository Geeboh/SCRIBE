import fs from 'node:fs';
import path from 'node:path';

const PACKAGE = 'omp-documenter';
const PACKAGE_VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const VERSIONS = [PACKAGE_VERSION, '2.1.4', '2.1.3', '2.1.2', '2.1.1', '2.1.0', '2.0.3', '2.0.2', '2.0.1'];

function directoryInfo(target) {
  try {
    const info = fs.lstatSync(target);
    if (info.isSymbolicLink()) return { path: target, status: 'unsafe', reason: 'symbolic-link' };
    if (!info.isDirectory()) return { path: target, status: 'unknown', reason: 'not-directory' };
    return { path: target, status: 'present' };
  } catch (error) {
    if (error.code === 'ENOENT') return { path: target, status: 'absent' };
    return { path: target, status: 'unknown', reason: error.message };
  }
}

function ownedDirectory(target, expectedVersion = null) {
  const base = directoryInfo(target);
  if (base.status !== 'present') return base;
  let packageJson;
  let marker;
  try {
    packageJson = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'));
    marker = JSON.parse(fs.readFileSync(path.join(target, '.omp-documenter-install.json'), 'utf8'));
  } catch {
    return { ...base, status: 'unknown', reason: 'missing-or-invalid-ownership-marker' };
  }
  const owned = packageJson?.name === PACKAGE
    && marker?.package === PACKAGE
    && ['omp-documenter-install.sh', 'omp-documenter-installer'].includes(marker?.managedBy)
    && marker?.version === packageJson?.version
    && (!expectedVersion || packageJson.version === expectedVersion);
  return { ...base, status: owned ? 'owned' : 'unknown', version: packageJson?.version ?? null, reason: owned ? null : 'ownership-mismatch' };
}

export function discoverInstallations({ home = process.env.HOME } = {}) {
  if (typeof home !== 'string' || !home) throw new Error('home is required.');
  const share = path.join(path.resolve(home), '.local', 'share');
  const stablePath = path.join(share, PACKAGE);
  const paths = [stablePath, ...VERSIONS.map(version => path.join(share, `${PACKAGE}-${version}`))];
  const entries = paths.map((entry, index) => ({ ...ownedDirectory(entry, index ? VERSIONS[index - 1] : null), role: index === 0 ? 'stable' : 'legacy' }));
  const active = entries.find(entry => entry.role === 'stable' && entry.status === 'owned')
    ?? entries.find(entry => entry.status === 'owned')
    ?? null;
  const duplicates = entries.filter(entry => entry.status === 'owned' && entry.path !== active?.path);
  const unknown = entries.filter(entry => ['unknown', 'unsafe'].includes(entry.status));
  return { schemaVersion: 1, package: PACKAGE, stablePath, active, entries, duplicates, unknown, cleanupDefault: 'dry-run', backupRetention: 'preserve-until-explicit-deletion' };
}

export function cleanupInstallations({ home = process.env.HOME, dryRun = true } = {}) {
  const plan = discoverInstallations({ home });
  const removable = plan.active?.role === 'stable' ? plan.duplicates : [];
  if (dryRun || !removable.length) return { ...plan, dryRun: true, removed: [], candidates: removable.map(entry => ({ path: entry.path, ownership: 'verified', effect: 'remove-owned-duplicate' })) };
  const removed = [];
  for (const entry of removable) {
    const current = ownedDirectory(entry.path, path.basename(entry.path).replace(`${PACKAGE}-`, ''));
    if (current.status !== 'owned') throw new Error(`Installation changed before cleanup: ${entry.path}`);
    fs.rmSync(entry.path, { recursive: true, force: false });
    if (fs.existsSync(entry.path)) throw new Error(`Cleanup verification failed: ${entry.path}`);
    removed.push(entry.path);
  }
  const receiptPath = path.join(plan.stablePath, '.scribe-install-receipt.json');
  fs.writeFileSync(receiptPath, `${JSON.stringify({ schemaVersion: 1, phase: 'cleanup-complete', package: PACKAGE, removed, backupRetention: plan.backupRetention, completedAt: new Date().toISOString() }, null, 2)}\n`, { flag: 'w', mode: 0o600 });
  return { ...discoverInstallations({ home }), dryRun: false, removed, candidates: removable.map(entry => ({ path: entry.path, ownership: 'verified', effect: 'remove-owned-duplicate' })), receiptPath };
}
