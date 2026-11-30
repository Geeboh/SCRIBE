import { createCodeIntelligenceProvider } from './intelligence/provider.mjs';

export function createNativeCodeIntelligenceProvider(options = {}) {
  return createCodeIntelligenceProvider({ ...options, useTersio: false });
}
