const capabilities = Object.freeze({
  schemaVersion: 1,
  providerId: 'tersio-codegraph',
  available: true,
  implementationId: '@krtclcdy/tersio',
  engineVersion: null,
  adapterVersion: '1',
  operations: ['indexInfo'],
  provenanceFields: ['projectRoot', 'syncMode', 'nodes', 'edges', 'files'],
  indexOwner: 'Tersio',
  readOnly: true,
  projectBindingMethod: 'owner-status',
  diagnostics: [{ code: 'DISCOVERY_ONLY', message: 'Status does not prove source freshness.' }],
});

export function createTersioCodeGraphAdapter({ readStatus } = {}) {
  if (typeof readStatus !== 'function') throw new Error('Tersio adapter requires an injected readStatus function.');
  return {
    async probe() {
      const result = await readStatus();
      return result?.ok === false ? { ...capabilities, available: false, diagnostics: [...capabilities.diagnostics, { code: 'TERSIO_UNAVAILABLE', message: 'Owner status is unavailable.' }] } : capabilities;
    },
    async query(request) {
      if (request?.operation !== 'indexInfo') return { status: 'UNSUPPORTED', trust: 'UNUSABLE', providerId: capabilities.providerId, diagnostics: [{ code: 'UNSUPPORTED', message: 'Tersio adapter is status-only.' }] };
      const result = await readStatus();
      if (result?.ok === false) return { status: result.status ?? 'ERROR', trust: 'UNUSABLE', providerId: capabilities.providerId, diagnostics: result.diagnostics ?? [] };
      return { status: 'OK', trust: 'DISCOVERY_ONLY', providerId: capabilities.providerId, result: result.status ?? result, sourceReferences: [], truncated: false, diagnostics: capabilities.diagnostics };
    },
  };
}
