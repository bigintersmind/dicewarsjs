// Chromium keeps URL backgrounds but drops gradients and shadows in forced colors.
// Check the actual CSS cascade, including states styled through descendant selectors.
import { pick, rules, selectorList, sheetNames, splitTopLevel } from '../helpers/cssSheets.js';

const STATE =
  /\[aria-(?:pressed|selected|checked)=['"]?true['"]?\]|\[aria-current(?:=[^\]]*)?\]|:checked/;
const SYSTEM_COLOR =
  /\b(?:Canvas|CanvasText|ButtonFace|ButtonText|ButtonBorder|Highlight|HighlightText|GrayText|LinkText)\b/;

// Cut after the compound that owns the state. Skip negated states.
function stateKey(selector) {
  const compounds = splitTopLevel(selector.replace(/\s*([>+~])\s*/g, ' $1'), /\s/);
  const index = compounds.findIndex(part =>
    STATE.test(part.replace(/:not\([^()]*(?:\([^()]*\)[^()]*)*\)/g, ''))
  );
  if (index !== -1)
    return compounds
      .slice(0, index + 1)
      .join(' ')
      .replace(/ ([>+~])/g, ' $1 ');
}

const isPanel = (body, selector) =>
  [...pick(body, 'background'), ...pick(body, 'background-image')].some(v =>
    /url\(|var\(--panel\)/.test(v)
  ) || ['.hub-shell', '.tt-dock'].includes(selector);
const isButton = body =>
  pick(body, 'border').some(v => /^(?:0|none)$/.test(v)) &&
  pick(body, 'background').some(v => !/^(?:transparent|none)$/.test(v));
const isIcon = (body, selector) =>
  pick(body, 'color').length > 0 &&
  /(?:\.tt-icon|(?:^|\s)svg)(?::[\w-]+(?:\([^)]*\))?)*$/.test(selector);

const sheets = sheetNames().map(sheet => {
  const author = [];
  const forced = [];
  for (const rule of rules(sheet)) {
    const target = rule.atRules.some(a => /forced-colors:\s*active/.test(a)) ? forced : author;
    target.push({ ...rule, selectors: selectorList(rule.selectors) });
  }
  return [sheet, author, forced];
});

const highlight = rule =>
  /(?:^|;)\s*(?:background|border|outline)(?:-color)?\s*:[^;]*\bHighlight\b/.test(rule.body);
const [, , globalRules] = sheets.find(([sheet]) => sheet === 'tabletop');
const shared = globalRules
  .filter(highlight)
  .flatMap(rule => rule.selectors)
  .filter(selector => selector.startsWith('#app '))
  .map(selector => selector.slice('#app '.length));

it.each(sheets)(
  '%s uses system colors for selection, panels, controls and icons',
  (sheet, author, forced) => {
    for (const { body } of forced) {
      expect(body).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|var\(/i);
      // Without forced-color-adjust: none Chromium can put a Canvas backplate
      // under HighlightText, making the text invisible.
      if (/(?:^|;)\s*background(?:-color)?\s*:\s*Highlight\b/.test(body)) {
        expect(pick(body, 'forced-color-adjust')).toContain('none');
        expect(pick(body, 'color')).toContain('HighlightText');
        expect(pick(body, 'border-color')).toContain('Highlight');
        expect(pick(body, 'box-shadow')).toContain('none');
      }
    }
    const missing = [];
    for (const { selectors, body, line } of author) {
      const later = selector =>
        forced.filter(rule => rule.line > line && rule.selectors.includes(selector));
      for (const selector of selectors) {
        const where = `${sheet}.css:${line} ${selector}`;
        const override = prop => later(selector).flatMap(rule => pick(rule.body, prop));
        const state = stateKey(selector);
        if (state && !shared.some(key => state.endsWith(key)) && !later(state).some(highlight))
          missing.push(`${where} needs a Highlight state`);
        if (isPanel(body, selector)) {
          if (!override('background').includes('Canvas'))
            missing.push(`${where} needs a Canvas background`);
        }
        if (isButton(body)) {
          if (!override('border').some(v => /\bsolid\b/.test(v) && SYSTEM_COLOR.test(v)))
            missing.push(`${where} needs a visible border`);
        }
        if (isIcon(body, selector)) {
          if (!override('color').some(v => v === 'inherit' || SYSTEM_COLOR.test(v)))
            missing.push(`${where} needs a system icon color`);
        }
      }
    }
    expect(missing).toEqual([]);
  }
);

// The checks above only see what these detectors match. If a rename (say of --panel)
// blinds one, the checks pass with nothing to check, so pin a few known matches.
it('still finds the known states, panels, buttons and icons', () => {
  const found = sheets.flatMap(([sheet, author]) =>
    author.flatMap(({ selectors, body }) =>
      selectors.flatMap(selector =>
        [
          stateKey(selector) && `state ${sheet} ${stateKey(selector)}`,
          isPanel(body, selector) && `panel ${sheet} ${selector}`,
          isButton(body) && `button ${sheet} ${selector}`,
          isIcon(body, selector) && `icon ${sheet} ${selector}`,
        ].filter(Boolean)
      )
    )
  );
  expect(found).toEqual(
    expect.arrayContaining([
      "state home .home-choices button[aria-pressed='true']",
      "state dialogs .dw-set-opt[aria-pressed='true']",
      "state competition .bot-entry[aria-pressed='true']",
      "state replay .replay-speed [aria-pressed='true']",
      'state hubs .dw-tab[aria-current]',
      'state tabletop .tt-player[aria-current]',
      'panel tabletop #pixi-canvas.dw-in-play',
      'panel tabletop .tt-card',
      'panel tabletop .tt-sidebar',
      'panel tabletop .tt-dock',
      'panel hubs .hub-shell',
      'panel home .home-sheet',
      'panel mapPreview .preview-card',
      'button dialogs .dw-set-opt',
      'button tabletop .tt-button.tt-gold',
      'icon tabletop .tt-status > .tt-icon',
      'icon replay .replay-summary > .tt-icon',
      'icon results .dw-report svg',
    ])
  );
});

it('keeps the rules art accent on system colours', () => {
  const [, , forced] = sheets.find(([sheet]) => sheet === 'dialogs');
  const fig = forced.find(rule => rule.selectors.includes('.dw-rules-fig'));
  expect(pick(fig.body, '--lilac')).toContain('Highlight');
  expect(pick(fig.body, '--ui-table-base')).toContain('HighlightText');
});
