/**
 * Vite plugin that adds the Cloudflare Web Analytics tag. Only the Pages deploy sets a token,
 * so dev servers, local builds and forks never report visits.
 */
export function webAnalytics(token) {
  return {
    name: 'web-analytics',
    transformIndexHtml() {
      if (!token) return [];
      return [
        {
          tag: 'script',
          attrs: {
            type: 'module',
            src: 'https://static.cloudflareinsights.com/beacon.min.js',
            // The game has one URL. Route tracking would count the replaceState call that
            // clears a shared replay link as a second page view.
            'data-cf-beacon': JSON.stringify({ token, spa: false }),
          },
          injectTo: 'body',
        },
      ];
    },
  };
}
