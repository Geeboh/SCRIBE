import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { statePath } from '../state.mjs';
const STATE_VERSION = 1;
const FIELD_PATH = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;
const MAX_STATE_BYTES = 16 * 1024 * 1024;

export const BUILTIN_SETTINGS = Object.freeze({
  intelligence: {
    provider: 'auto',
    preference: ['tersio-codegraph', 'omp-native'],
    allowStandaloneInstall: false,
    allowExternalNetwork: false,
    directOwnerCacheAccess: false,
    requireFreshnessForVerifiedClaims: true,
    maxQueryResults: 100,
    maxConcurrentWorkers: 4,
    graphDiscoveryOnlyWhenUnverifiable: true,
  },
  documentation: {
    mode: 'maintain',
    docsDir: 'docs',
    frontpageTargets: ['README.md', 'INDEX.md'],
    archiveBeforeOverhaul: true,
    previewDestructiveEdits: true,
    preserveManualRegions: true,
    style: { mode: 'existing-then-fresh', storedProfileId: null },
  },
  quality: {
    requireDirectEvidence: true,
    optionalValidators: ['vale', 'lychee'],
    externalLinks: 'offline-skip',
    coverageCategories: ['api', 'cli', 'config', 'user-tasks', 'architecture', 'operations'],
  },
  dashboard: {
    bind: '127.0.0.1',
    allowLan: false,
    authRequired: true,
    projectAllowedRoots: [],
    updatesRequireConsent: true,
  },
  diagnostics: {
    jsonl: true,
    redactSensitive: true,
    zipAnalysisWithoutExtraction: true,
    maxExportBytes: 100 * 1024 * 1024,
  },
  run: { dryRun: false, resume: true },
});

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function own(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}


function flatten(value, prefix = '', output = {}) {
  if (!object(value)) {
    if (prefix) output[prefix] = value;
    return output;
  }
  const entries = Object.entries(value);
  if (!entries.length && prefix) output[prefix] = {};
  for (const [key, child] of entries) flatten(child, prefix ? `${prefix}.${key}` : key, output);
  return output;
}

function readPath(value, parts) {
  let current = value;
  for (const part of parts) {
    if (!object(current) || !own(current, part)) return undefined;
    current = Object.getOwnPropertyDescriptor(current, part)?.value;
  }
  return current;
}

function writePath(value, parts, next) {
  let current = value;
  for (const part of parts.slice(0, -1)) {
    if (!object(Object.getOwnPropertyDescriptor(current, part)?.value)) Object.defineProperty(current, part, { value: {}, enumerable: true, configurable: true, writable: true });
    current = Object.getOwnPropertyDescriptor(current, part)?.value;
  }
  Object.defineProperty(current, parts.at(-1), { value: clone(next), enumerable: true, configurable: true, writable: true });
}

function deletePath(value, parts) {
  if (!object(value) || !parts.length || !own(value, parts[0])) return false;
  if (parts.length === 1) {
    delete value[parts[0]];
    return true;
  }
  const changed = deletePath(value[parts[0]], parts.slice(1));
  if (changed && object(value[parts[0]]) && Object.keys(value[parts[0]]).length === 0) delete value[parts[0]];
  return changed;
}

function validateFieldPath(value) {
  if (Array.isArray(value)) value = value.join('.');
  if (typeof value !== 'string' || !FIELD_PATH.test(value)) throw new TypeError('Setting path must contain dot-separated field names.');
  const parts = value.split('.');
  if (parts.some(part => ['__proto__', 'prototype', 'constructor'].includes(part))) throw new TypeError('Setting path contains a reserved field name.');
  return value;
}

function statePathFor(options = {}) {
  if (typeof options.statePath === 'string' && options.statePath) return path.resolve(options.statePath);
  if (typeof options.settingsPath === 'string' && options.settingsPath) return path.resolve(options.settingsPath);
  if (typeof options.file === 'string' && options.file) return path.resolve(options.file);
  if (typeof options.root === 'string' && options.root) return path.join(statePath(path.resolve(options.root), { mutate: options.mutate === true, allowIncomplete: options.mutate === true }), 'settings.json');
  return null;
}

function safeParent(directory) {
  const absolute = path.resolve(directory);
  const parts = absolute.split(path.sep);
  let cursor = parts[0] === '' ? path.sep : parts[0];
  for (const part of parts.slice(1)) {
    if (!part) continue;
    cursor = path.join(cursor, part);
    try {
      const info = fs.lstatSync(cursor);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Unsafe settings directory: ${cursor}`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      fs.mkdirSync(cursor, { mode: 0o700 });
    }
  }
  return absolute;
}

function readState(file) {
  if (!file) return { version: STATE_VERSION, global: {}, projects: {} };
  let info;
  try { info = fs.lstatSync(file); } catch (error) {
    if (error.code === 'ENOENT') return { version: STATE_VERSION, global: {}, projects: {} };
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink() || info.nlink > 1) throw new Error('Refusing unsafe settings state file.');
  if (info.size > MAX_STATE_BYTES) throw new Error(`Settings state exceeds ${MAX_STATE_BYTES}-byte limit.`);
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { throw new Error(`Cannot read settings state: ${error.message}`); }
  if (!object(parsed)) throw new Error('Settings state must be a JSON object.');
  if (parsed.version !== undefined && parsed.version !== STATE_VERSION) throw new Error(`Unsupported settings state version ${parsed.version}.`);
  return normalizeState(parsed);
}

function normalizeState(value) {
  const state = clone(value) ?? {};
  state.version = STATE_VERSION;
  if (!object(state.global)) state.global = object(state.globalDefaults) ? state.globalDefaults : {};
  if (!object(state.projects)) state.projects = object(state.projectOverrides) ? state.projectOverrides : {};
  delete state.globalDefaults;
  delete state.projectOverrides;
  return state;
}

function writeState(file, state) {
  if (!file) return;
  const directory = safeParent(path.dirname(file));
  const target = path.resolve(file);
  try {
    const info = fs.lstatSync(target);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink > 1) throw new Error('Refusing unsafe settings state file.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const temporary = path.join(directory, `.${path.basename(target)}.tmp-${crypto.randomUUID()}`);
  let fd;
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(fd, `${JSON.stringify(state, null, 2)}\n`);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temporary, target);
    try {
      const directoryFd = fs.openSync(directory, fs.constants.O_RDONLY);
      try { fs.fsyncSync(directoryFd); } finally { fs.closeSync(directoryFd); }
    } catch {
      // Some filesystems do not permit directory fsync. The rename remains atomic.
    }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function layersFor(options, state) {
  const layers = object(options.layers) ? options.layers : {};
  const builtin = options.builtInDefaults ?? options.builtinDefaults ?? options.builtIn ?? options.factoryDefaults ?? options.defaultSettings ?? options.defaults ?? options.default ?? layers.default ?? BUILTIN_SETTINGS;
  const global = options.globalDefaults ?? options.globalDefault ?? options.global ?? layers.global ?? state.global ?? {};
  const projectId = options.projectId ?? options.projectKey ?? options.projectName ?? (typeof options.project === 'string' ? options.project : null) ?? options.id ?? layers.projectId ?? null;
  let project = options.projectOverrides ?? options.projectOverride ?? (typeof options.project === 'string' ? {} : options.project) ?? layers.project ?? {};
  if (projectId && object(project) && own(project, projectId) && object(project[projectId])) project = project[projectId];
  else if (projectId && object(state.projects) && object(state.projects[projectId]) && (options.projectOverrides === undefined && options.projectOverride === undefined && options.project === undefined && layers.project === undefined)) project = state.projects[projectId];
  const run = options.runOverrides ?? options.runOverride ?? options.run ?? layers.run ?? {};
  return { default: object(builtin) ? builtin : {}, global: object(global) ? global : {}, project: object(project) ? project : {}, run: object(run) ? run : {}, projectId };
}

function settingResolution(layers) {
  const paths = new Set();
  for (const layer of Object.values(layers)) for (const key of Object.keys(flatten(layer))) paths.add(key);
  const effective = {};
  const fields = {};
  const origins = {};
  for (const key of [...paths].sort()) {
    const parts = key.split('.');
    let selected;
    let origin = 'default';
    for (const [name, layer] of [['run', layers.run], ['project', layers.project], ['global', layers.global], ['default', layers.default]]) {
      const candidate = readPath(layer, parts);
      if (candidate !== undefined && candidate !== null) {
        selected = candidate;
        origin = name;
        break;
      }
    }
    if (selected === undefined) continue;
    writePath(effective, parts, selected);
    origins[key] = origin;
    fields[key] = {
      value: clone(selected),
      origin,
      inherited: origin !== 'run',
      isOverridden: origin !== 'default',
      validation: { valid: true, errors: [] },
    };
  }
  return { effective, fields, origins };
}

/** Resolve effective settings and per-field inheritance metadata. */
export function resolveSettings(options = {}) {
  if (!object(options)) throw new TypeError('resolveSettings options must be an object.');
  const file = statePathFor(options);
  const state = options.state ? normalizeState(options.state) : readState(file);
  const layers = layersFor(options, state);
  const resolution = settingResolution(layers);
  return {
    version: STATE_VERSION,
    effective: resolution.effective,
    settings: resolution.effective,
    values: resolution.effective,
    fields: resolution.fields,
    origins: resolution.origins,
    layers: clone(layers),
    state,
    statePath: file,
  };
}

function normalizeRestoreOptions(input, rest) {
  if (typeof input === 'string') return { ...rest, statePath: input };
  if (!object(input)) throw new TypeError('restoreSetting options must be an object.');
  return { ...input };
}

/** Restore a field, section, project or all settings in one atomic JSON update. */
function restoreSettingUnlocked(input, ...rest) {
  const options = normalizeRestoreOptions(input, rest[0] ?? {});
  const file = statePathFor({ ...options, mutate: true });
  const state = options.state ? normalizeState(options.state) : readState(file);
  const expectedVersion = options.expectedVersion;
  if (expectedVersion !== undefined && state.version !== expectedVersion) throw new Error('Settings state version changed during restore.');
  const scopeValue = String(options.scope ?? options.type ?? (options.factoryDefaults ? 'factory' : options.section ? 'section' : options.path || options.field || options.key || options.setting ? 'field' : 'project')).toLowerCase();
  const scope = ['defaults', 'reset', 'all', 'factory-defaults', 'factorydefaults', 'factory_default'].includes(scopeValue) ? 'factory' : scopeValue;
  if (!['field', 'section', 'project', 'factory'].includes(scope)) throw new TypeError(`Unsupported settings restore scope: ${scopeValue}`);
  const projectId = options.projectId ?? options.projectKey ?? options.projectName ?? (typeof options.project === 'string' ? options.project : null) ?? options.id ?? null;
  const requestedLayer = String(options.layer ?? (projectId ? 'project' : 'global')).toLowerCase();
  const layerName = requestedLayer === 'global-default' || requestedLayer === 'globaldefault' ? 'global' : requestedLayer;
  const pathValue = options.path ?? options.field ?? options.key ?? options.setting ?? options.section ?? options.sectionPath;
  let targetPath = null;
  if (scope === 'field' || scope === 'section') targetPath = validateFieldPath(pathValue);
  if ((scope === 'field' || scope === 'section' || scope === 'project') && layerName === 'project' && (!projectId || typeof projectId !== 'string')) throw new TypeError('projectId is required for project setting restore.');
  if ((scope === 'field' || scope === 'section') && !['project', 'global'].includes(layerName)) throw new TypeError('Setting layer must be project or global.');

  if (scope === 'factory') {
    state.global = {};
    state.projects = {};
  } else if (scope === 'project') {
    delete state.projects[projectId];
  } else {
    const target = layerName === 'project' ? state.projects[projectId] : state.global;
    if (target && targetPath) deletePath(target, targetPath.split('.'));
    if (layerName === 'project' && target && Object.keys(target).length === 0) delete state.projects[projectId];
  }
  state.version = STATE_VERSION;
  writeState(file, state);
  const result = {
    restored: { scope, path: targetPath, layer: scope === 'factory' ? null : layerName, projectId: scope === 'factory' ? null : projectId },
    state: clone(state),
    statePath: file,
  };
  Object.assign(result, resolveSettings({ ...options, state }));
  return result;
}
export function restoreSetting(input, ...rest) {
  const options = normalizeRestoreOptions(input, rest[0] ?? {});
  const file = statePathFor({ ...options, mutate: true });
  if (!file) return restoreSettingUnlocked(input, ...rest);
  safeParent(path.dirname(file));
  const lock = `${file}.lock`;
  let fd;
  let locked = false;
  try {
    fd = fs.openSync(lock, 'wx', 0o600);
    locked = true;
    return restoreSettingUnlocked(input, ...rest);
  } catch (error) {
    if (error.code === 'EEXIST') {
      const conflict = new Error('Settings state is locked by another writer.');
      conflict.code = 'DOCUMENTER_SETTINGS_LOCKED';
      throw conflict;
    }
    throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (locked) {
      try { fs.unlinkSync(lock); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
}

export { STATE_VERSION as SETTINGS_STATE_VERSION };
