import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  restoreSetting,
  resolveSettings,
} from '../lib/intelligence/settings.mjs';

const builtInDefaults = {
  intelligence: { provider: 'auto', maxQueryResults: 100 },
  documentation: { mode: 'maintain', docsDir: 'docs' },
  diagnostics: { redactSensitive: true },
};

function stateFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'documenter-settings-'));
  const statePath = path.join(root, 'settings.json');
  fs.writeFileSync(statePath, JSON.stringify({
    version: 1,
    global: { intelligence: { provider: 'native' }, diagnostics: { redactSensitive: false } },
    projects: {
      alpha: { documentation: { mode: 'initial', docsDir: 'docs/alpha' }, intelligence: { provider: 'tersio' } },
      beta: { documentation: { mode: 'frontpage' } },
    },
    unrelated: { keep: true },
  }, null, 2));
  return { root, statePath };
}

test('resolveSettings applies run, project, global and built-in precedence with field origins', () => {
  const result = resolveSettings({
    builtInDefaults,
    globalDefaults: { intelligence: { provider: 'native', maxQueryResults: 200 } },
    projectOverrides: { intelligence: { provider: 'tersio' }, documentation: { mode: 'initial' } },
    runOverrides: { documentation: { mode: 'frontpage' } },
    projectId: 'alpha',
  });
  assert.equal(result.effective.intelligence.provider, 'tersio');
  assert.equal(result.effective.intelligence.maxQueryResults, 200);
  assert.equal(result.effective.documentation.mode, 'frontpage');
  assert.equal(result.effective.documentation.docsDir, 'docs');
  assert.equal(result.fields['documentation.mode'].origin, 'run');
  assert.equal(result.fields['intelligence.provider'].origin, 'project');
  assert.equal(result.fields['intelligence.maxQueryResults'].origin, 'global');
  assert.equal(result.fields['diagnostics.redactSensitive'].origin, 'default');
  assert.equal(result.fields['documentation.docsDir'].inherited, true);
});

test('resolveSettings reads project state and keeps unrelated state fields', () => {
  const { statePath } = stateFixture();
  const result = resolveSettings({ statePath, projectId: 'alpha', builtInDefaults });
  assert.equal(result.effective.documentation.mode, 'initial');
  assert.equal(result.effective.intelligence.provider, 'tersio');
  assert.equal(result.effective.diagnostics.redactSensitive, false);
  assert.equal(result.state.unrelated.keep, true);
});

test('restoreSetting removes one field, one section and one project override atomically', () => {
  const { statePath } = stateFixture();
  restoreSetting({ statePath, projectId: 'alpha', scope: 'field', path: 'documentation.mode' });
  let state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  assert.deepEqual(state.projects.alpha.documentation, { docsDir: 'docs/alpha' });
  assert.equal(state.projects.alpha.intelligence.provider, 'tersio');

  restoreSetting({ statePath, projectId: 'alpha', scope: 'section', path: 'intelligence' });
  state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  assert.equal(Object.hasOwn(state.projects.alpha, 'intelligence'), false);
  assert.deepEqual(state.projects.alpha.documentation, { docsDir: 'docs/alpha' });

  restoreSetting({ statePath, projectId: 'alpha', scope: 'project' });
  state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  assert.equal(Object.hasOwn(state.projects, 'alpha'), false);
  assert.equal(Object.hasOwn(state.projects, 'beta'), true);
  assert.equal(state.unrelated.keep, true);
});

test('restoreSetting factory reset is one transactional state update', () => {
  const { statePath } = stateFixture();
  const result = restoreSetting({ statePath, scope: 'factory' });
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  assert.deepEqual(state.global, {});
  assert.deepEqual(state.projects, {});
  assert.deepEqual(state.unrelated, { keep: true });
  assert.equal(result.restored.scope, 'factory');
});
test('restoreSetting rejects prototype-pollution field paths', () => {
  const { statePath } = stateFixture();
  assert.throws(() => restoreSetting({ statePath, projectId: 'alpha', scope: 'field', path: '__proto__.polluted' }), /reserved field name/);
});
