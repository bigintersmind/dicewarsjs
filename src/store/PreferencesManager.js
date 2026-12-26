const STORAGE_KEY = 'dicewars_prefs';

// Keep the existing saved values. The retired styles load as the default.
export const DICE_STYLES = {
  'Dice + number': 'dice',
  'Number only': 'number',
};

export const DEFAULTS = {
  theme: 'dark',
  colorBlindMode: false,
  diceDisplayMode: DICE_STYLES['Dice + number'],
  animationSpeed: 2,
  reducedMotion: 'system', // 'system' | 'on' | 'off'
  muted: false,
  boardHints: 'on', // 'on' | 'off'
  // Applies only to attack previews. Inspecting the largest group always shows its links.
  showConnections: 'on', // 'on' | 'off'
  // Whether the first press on a target attacks. Keyboard activation always previews.
  oneClickAttack: 'mouse', // 'mouse' | 'on' | 'off'
  rollOnReselect: 'on', // 'on' | 'off'
  // Not a setting. Until the player finishes a game, boards are picked so they move first.
  playedBefore: false,
};

const isOnOff = value => value === 'on' || value === 'off';

const VALIDATORS = {
  theme: v => v === 'dark' || v === 'light',
  colorBlindMode: v => typeof v === 'boolean',
  diceDisplayMode: v => Object.values(DICE_STYLES).includes(v),
  animationSpeed: v => typeof v === 'number' && v > 0 && v <= 10,
  reducedMotion: v => v === 'system' || isOnOff(v),
  muted: v => typeof v === 'boolean',
  boardHints: isOnOff,
  showConnections: isOnOff,
  oneClickAttack: v => v === 'mouse' || isOnOff(v),
  rollOnReselect: isOnOff,
  playedBefore: v => typeof v === 'boolean',
};

/**
 * Mouse players can hover for the odds, so by default only they skip the preview.
 * @param {string} mode - The oneClickAttack preference
 * @param {string} [pointerType] - From the pointer event. Keyboard activation has none.
 */
export function attacksOnFirstPress(mode = DEFAULTS.oneClickAttack, pointerType) {
  return mode === 'on' ? Boolean(pointerType) : mode === 'mouse' && pointerType === 'mouse';
}

function isKnown(key) {
  if (Object.hasOwn(DEFAULTS, key)) return true;
  console.warn(`[PreferencesManager] Unknown preference key: "${key}"`);
  return false;
}

export function createPreferencesManager() {
  let prefs = { ...DEFAULTS };
  const listeners = new Set();

  // Load from localStorage
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      // Only merge known keys with valid values to avoid stale/invalid data
      for (const key of Object.keys(DEFAULTS)) {
        if (VALIDATORS[key](parsed[key])) prefs[key] = parsed[key];
      }
      // Before one-click attacks, this asked for the Roll dice button every time. Keep that.
      if (parsed.rollOnReselect === 'off' && parsed.oneClickAttack === undefined) {
        prefs.oneClickAttack = 'off';
      }
    }
  } catch (err) {
    console.warn('[PreferencesManager] Failed to load preferences:', err);
  }

  // Track system reduced-motion preference
  let systemReducedMotion = false;
  let motionQuery = null;

  try {
    motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    systemReducedMotion = motionQuery.matches;
    motionQuery.addEventListener('change', handleMotionChange);
  } catch (err) {
    console.warn('[PreferencesManager] Cannot detect system motion preference:', err);
  }

  function handleMotionChange(e) {
    systemReducedMotion = e.matches;
    notify();
  }

  function notify() {
    for (const fn of listeners) {
      try {
        fn(prefs);
      } catch (err) {
        console.error('[PreferencesManager] Subscriber threw:', err);
      }
    }
  }

  function set(key, value) {
    if (!isKnown(key)) return false;
    if (!VALIDATORS[key](value)) {
      console.warn(`[PreferencesManager] Invalid value for "${key}":`, value);
      return false;
    }
    if (prefs[key] === value) return true;
    prefs = { ...prefs, [key]: value };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (err) {
      console.warn('[PreferencesManager] Failed to save preferences:', err);
    }
    notify();
    return true;
  }

  return {
    get: key => (isKnown(key) ? prefs[key] : undefined),
    getAll: () => ({ ...prefs }),
    set,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    effectiveReducedMotion() {
      return prefs.reducedMotion === 'system' ? systemReducedMotion : prefs.reducedMotion === 'on';
    },
    destroy() {
      motionQuery?.removeEventListener('change', handleMotionChange);
      listeners.clear();
    },
  };
}
