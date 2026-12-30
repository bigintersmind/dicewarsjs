// @vitest-environment jsdom
import { LOOKS, PREFS_KEY } from '../../scripts/lib/screens.mjs';
import { createPreferencesManager } from '../../src/store/PreferencesManager.js';

// The game ignores preferences it doesn't know, so every look would be photographed as the dark one.
it.each(Object.entries(LOOKS))('saves the %s look the way the game reads it', (_, look) => {
  localStorage.setItem(PREFS_KEY, JSON.stringify(look));
  expect(createPreferencesManager().getAll()).toMatchObject(look);
});
