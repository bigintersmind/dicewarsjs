// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { createGameStore } from '../../../src/store/GameStore.js';
import { useGameStore } from '../../../src/ui/hooks/useGameStore.js';
import { uiHost } from '../fixtures.js';

const host = uiHost();

function mount(select) {
  const store = createGameStore({ aiSpeed: 1 });
  const renders = vi.fn();
  function Probe() {
    const value = useGameStore(store, select);
    renders(value);
    return h('p', null, JSON.stringify(value));
  }
  act(() => render(h(Probe), host));
  return { store, renders };
}

it('follows every selected value and ignores the rest of the store', () => {
  const { store, renders } = mount(s => [s.screen, s.aiSpeed]);
  expect(host.textContent).toBe('["title",1]');
  act(() => store.setState({ aiSpeed: 2 }));
  expect(host.textContent).toBe('["title",2]');
  const before = renders.mock.calls.length;
  act(() => store.setState({ focusedAreaId: 3 }));
  expect(renders).toHaveBeenCalledTimes(before);
});

it.each([
  ['number', s => s.aiSpeed],
  ['string', s => s.screen],
  ['object', s => s.config],
  ['null', s => s.gameState],
])('rejects a selector that returns a bare %s on the first render', (_, select) => {
  expect(() => mount(select)).toThrow(/must return an array/);
});

it('reports a selector that stops returning an array instead of freezing silently', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { store } = mount(s => (s.aiSpeed === 1 ? [s.aiSpeed] : s.aiSpeed));
  act(() => store.setState({ aiSpeed: 2 }));
  expect(error).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ message: expect.stringMatching(/must return an array/) })
  );
  error.mockRestore();
});
