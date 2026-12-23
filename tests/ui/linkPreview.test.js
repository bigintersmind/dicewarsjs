import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GAME_URL } from '../../src/game/dailyShare.js';

const indexHtml = readFileSync('index.html', 'utf8');
const tag = property =>
  new RegExp(`<meta\\s+(?:property|name)="${property}"\\s+content="([^"]+)"`).exec(indexHtml)?.[1];

/** The first start-of-frame segment holds a JPEG's height and width. */
function jpegSize(data) {
  expect(data.readUInt16BE(0)).toBe(0xffd8);
  for (let at = 2; at < data.length; at += 2 + data.readUInt16BE(at + 2)) {
    const marker = data[at + 1];
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { width: data.readUInt16BE(at + 7), height: data.readUInt16BE(at + 5) };
    }
  }
  return null;
}

it.each(['description', 'og:title', 'og:description', 'og:image:alt'])(
  'gives link previews a %s',
  property => {
    expect(tag(property)).toBeTruthy();
  }
);

it('points link previews at the live game with a large image', () => {
  expect(tag('og:url')).toBe(GAME_URL);
  expect(tag('twitter:card')).toBe('summary_large_image');
});

it('links a shipped preview image at its declared size', () => {
  const image = tag('og:image');
  expect(image.startsWith(GAME_URL)).toBe(true); // Crawlers don't resolve relative URLs.
  expect(jpegSize(readFileSync(resolve('public', image.slice(GAME_URL.length))))).toEqual({
    width: Number(tag('og:image:width')),
    height: Number(tag('og:image:height')),
  });
});
