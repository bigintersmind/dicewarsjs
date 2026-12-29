import { useEffect, useRef } from 'preact/hooks';

// Route changes unmount the old trigger. Leave later focus changes to the player.
// A screen that arrives under an open dialog isn't ready until that dialog closes.
export function useMountFocus(ready = true) {
  const ref = useRef(null);
  const claimed = useRef(false);
  useEffect(() => {
    if (!ready || claimed.current) return;
    claimed.current = true;
    ref.current?.focus({ preventScroll: true });
  }, [ready]);
  return ref;
}

// Window bubble runs after the board and Settings. Rules claims Escape in capture.
export function useEscape(action, capture = false) {
  useEffect(() => {
    if (!action) return;
    function handleKey(event) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (capture) event.preventDefault();
      action(event);
    }
    window.addEventListener('keydown', handleKey, capture);
    return () => window.removeEventListener('keydown', handleKey, capture);
  }, [action, capture]);
}
