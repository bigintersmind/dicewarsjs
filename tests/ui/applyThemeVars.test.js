// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { applyThemeVars, VAR_MAP } from '../../src/ui/applyThemeVars.js';
import { THEMES } from '../../src/renderer/themes.js';

const indexHtml = readFileSync('index.html', 'utf8');

it('seeds the dark palette, page background and browser chrome before JS loads', () => {
  const seeds = [...indexHtml.matchAll(/(--ui-[\w-]+):\s*([^;]+);/g)];
  expect(seeds.map(m => m[1]).sort()).toEqual(Object.keys(VAR_MAP).sort());
  for (const [, cssVar, value] of seeds) {
    expect(value).toBe(THEMES.dark[VAR_MAP[cssVar]]);
  }
  expect(indexHtml).toMatch(/:root\s*\{[^}]*color-scheme:\s*dark;/);
  expect(indexHtml).toMatch(/body\s*\{[^}]*background: var\(--ui-body-bg\)/);
  expect(indexHtml).toContain(`<meta name="theme-color" content="${THEMES.dark.bodyBg}"`);
});

describe('applyThemeVars', () => {
  // The CSS keyword each theme gives native widgets.
  const COLOR_SCHEMES = { dark: 'dark', light: 'light' };
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  beforeAll(() => document.head.appendChild(meta));
  afterAll(() => meta.remove());

  function expectApplied(name) {
    const theme = THEMES[name];
    const { style } = document.documentElement;
    const wrong = Object.entries(VAR_MAP)
      .filter(([cssVar, key]) => !theme[key] || style.getPropertyValue(cssVar) !== theme[key])
      .map(([cssVar, key]) => `${name} theme: ${cssVar} (${key})`);
    expect(wrong).toEqual([]);
    // A new theme needs its own entry here.
    expect(Object.keys(COLOR_SCHEMES)).toContain(name);
    expect(style.getPropertyValue('color-scheme')).toBe(COLOR_SCHEMES[name]);
    expect(meta.content).toBe(theme.bodyBg);
  }

  it.each(Object.keys(THEMES))(
    'switches the entire palette and native widgets to the %s theme',
    name => {
      applyThemeVars(name);
      expectApplied(name);
    }
  );

  it('falls back to dark for an unknown theme', () => {
    applyThemeVars('light');
    applyThemeVars('unknown');
    expectApplied('dark');
  });
});
