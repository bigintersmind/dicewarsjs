import { useState, useEffect } from 'preact/hooks';

// The comparison below walks the tuple. Any other shape has no length to walk
// and would leave the component on its first value without an error.
function selectTuple(select, state) {
  const value = select(state);
  if (!Array.isArray(value)) {
    throw new TypeError('useGameStore: the selector must return an array of values');
  }
  return value;
}

/**
 * Subscribe to a fixed tuple of related values derived from the store
 * alone. Focus and pointer updates should leave unrelated components untouched.
 * @template {unknown[]} T
 * @param {object} store
 * @param {(s: import('../../store/GameStore.js').StoreState) => T} select
 * @returns {T}
 */
export function useGameStore(store, select) {
  const [value, setValue] = useState(() => selectTuple(select, store.getState()));
  useEffect(() => {
    let current = value;
    function update(state) {
      const next = selectTuple(select, state);
      for (let i = 0; i < next.length; i++) {
        if (next[i] !== current[i]) {
          current = next;
          setValue(next);
          return;
        }
      }
    }
    update(store.getState()); // Catch writes between render and subscription.
    return store.subscribe(update);
  }, [store]);
  return value;
}
