import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateCoverage, validateDocumentation } from '../lib/intelligence/qa.mjs';

test('validates Markdown anchors and local links without checking remote links', () => {
  const result = validateDocumentation({
    documents: [
      {
        path: 'index.md',
        content: [
          '# Home',
          '',
          'See [installation](guide.md#installation).',
          'See [missing](guide.md#missing).',
          'See [remote](https://example.com/guide).',
        ].join('\n'),
      },
      {
        path: 'guide.md',
        content: ['# Installation {#installation}', '', '<a id="custom-anchor"></a>', '', '# Repeat', '# Repeat'].join('\n'),
      },
    ],
  });

  assert.equal(result.links.find(link => link.target === 'guide.md#installation').status, 'OK');
  assert.equal(result.links.find(link => link.target === 'guide.md#missing').status, 'BROKEN');
  assert.equal(result.links.find(link => link.target === 'https://example.com/guide').status, 'NOT_RUN');
  const guide = result.documents.find(document => document.path === 'guide.md');
  assert.deepEqual(guide.anchors.filter(anchor => ['installation', 'custom-anchor', 'repeat', 'repeat-1'].includes(anchor)), [
    'installation',
    'custom-anchor',
    'repeat',
    'repeat-1',
  ]);
});

test('marks unsupported broad claims as unverified', () => {
  const result = validateDocumentation({
    documents: [{ path: 'claims.md', content: '# Claims\n' }],
    claims: [{ id: 'claim-1', document: 'claims.md', text: 'This command always succeeds.', status: 'VERIFIED', evidence: [] }],
  });

  assert.equal(result.claims[0].status, 'UNVERIFIED');
  assert.equal(result.issues.some(issue => issue.code === 'UNSUPPORTED_BROAD_CLAIM'), true);
});

test('calculates coverage with traceable numerator, denominator and exclusions', () => {
  const result = calculateCoverage({
    requiredItems: [
      { id: 'cli:start', category: 'cli', status: 'VERIFIED' },
      { id: 'cli:stop', category: 'cli', status: 'INFERRED' },
      { id: 'task:recover', category: 'tasks', status: 'UNKNOWN' },
      { id: 'config:generated', category: 'configuration', status: 'EXCLUDED', exclusionReason: 'Generated elsewhere.' },
    ],
  });

  assert.equal(result.numerator, 1);
  assert.equal(result.denominator, 3);
  assert.equal(result.exclusions.length, 1);
  assert.equal(result.exclusions[0].id, 'config:generated');
  assert.equal(result.byCategory.cli.numerator, 1);
  assert.equal(result.byCategory.cli.denominator, 2);
  assert.equal(result.byCategory.configuration.denominator, 0);
  assert.equal(result.unknown.includes('task:recover'), true);
  assert.equal(result.inferred.includes('cli:stop'), true);
});
