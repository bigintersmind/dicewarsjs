import { build } from 'vite';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webAnalytics } from '../../scripts/lib/web-analytics.mjs';

async function buildPage(token) {
  // macOS links its temp folder, and Vite rejects a root that isn't the real path.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'web-analytics-')));
  try {
    writeFileSync(join(root, 'index.html'), '<!doctype html><html><body></body></html>');
    const { output } = await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [webAnalytics(token)],
      build: { write: false },
    });
    return output.find(file => file.fileName === 'index.html').source;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('web analytics tag', () => {
  it('survives the build with a readable token and no route tracking', async () => {
    const [tag] = (await buildPage('abc123')).match(/<script[^>]*beacon[^>]*>/);
    expect(tag).toContain('type="module"');
    expect(tag).toContain('src="https://static.cloudflareinsights.com/beacon.min.js"');
    const settings = tag.match(/data-cf-beacon="([^"]*)"/)[1].replaceAll('&quot;', '"');
    expect(JSON.parse(settings)).toEqual({ token: 'abc123', spa: false });
  });

  it.each([undefined, ''])('is left out without a token (%j)', async token => {
    expect(await buildPage(token)).not.toContain('beacon');
  });
});
