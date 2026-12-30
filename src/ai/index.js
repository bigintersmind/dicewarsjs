/**
 * AI index: re-exports aiConfig.js in full (the registry, its helpers, and the
 * load_* loaders). Strategy implementations are not exported here. Balanced
 * comes with the registry. The others load on demand through
 * getAIImplementation() or the loaders.
 */
export * from './aiConfig.js';
