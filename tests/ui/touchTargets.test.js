/**
 * jsdom cannot measure layout. Pin the touch sizes in the external sheets,
 * including any compact overrides. Desktop and touch now share these floors.
 */
import { readFileSync } from 'node:fs';

function values(sheet, selector, property) {
  const css = readFileSync(`src/ui/${sheet}.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, names]) => names.split(',').some(name => name.trim() === selector))
    .flatMap(([, , body]) => body.split(';').map(rule => rule.trim()))
    .filter(declaration => declaration.startsWith(`${property}:`))
    .map(declaration => declaration.slice(property.length + 1).trim());
}

describe('Tabletop touch targets', () => {
  it.each([
    ['home', '.home-choices', 40],
    ['home', '.home-options .home-choices', 40],
    ['home', '.custom-luck .home-choices', 40],
    ['home', '.home-options .home-primary', 44],
    ['home', '.home-sizes', 40],
    ['home', '.home-footer .dw-footlink', 40],
    ['dailyChallenge', '.home-daily .daily-tile', 44],
    ['tabletop', '.tt-button', 44],
    ['tabletop', '.tt-button.tt-small', 40],
    ['dialogs', '.dw-set-opt', 44],
    ['dialogs', '.dw-rules-close', 44],
    ['results', '.dw-share-btn', 44],
    ['results', '.dw-daily-name', 44],
    ['hubs', '.dw-tab', 40],
    ['hubs', '.hub-submit', 44],
    ['competition', '.bot-entry', 44],
    ['competition', '.bot-choices button', 40],
    ['leaderboard', '.dw-lb-scroll th button', 44],
    ['leaderboard', '.lb-matches summary', 44],
  ])('%s keeps %s at least %ipx tall', (sheet, selector, minimum) => {
    const heights = values(sheet, selector, 'min-height');
    expect(heights.length).toBeGreaterThan(0);
    for (const value of heights) {
      const pixels = value.match(/^(?:max\()?([0-9]+)px/);
      expect(Number(pixels?.[1])).toBeGreaterThanOrEqual(minimum);
    }
  });

  it('reserves a square for the Rules close control', () => {
    expect(values('dialogs', '.dw-rules-close', 'min-width')).toEqual(['44px']);
  });

  it('sizes replay speed and sharing controls even in landscape', () => {
    expect(values('replay', '.replay-deck', '--button-size')).toEqual(['44px', '40px']);
    for (const selector of ['.replay-speed button', '.replay-deck .replay-copy']) {
      expect(values('replay', selector, 'min-height')).toEqual(['var(--button-size)']);
    }
  });

  it('sets an explicit height on native WebKit selects and avoids zooming the daily input', () => {
    expect(values('home', '.custom-seat select', 'height')).toEqual(['40px']);
    expect(values('results', '.dw-daily-name', 'font-size')).toEqual(['16px']);
  });
});
