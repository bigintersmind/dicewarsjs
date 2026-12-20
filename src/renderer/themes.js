/**
 * Theme Definitions
 *
 * Dark and light theme color palettes for both the PixiJS renderer
 * and the Preact UI overlay.
 *
 * Every key but `colorScheme` is a color. That one is the CSS `color-scheme`
 * keyword the DOM layer hands to the browser for the widgets the page does not
 * paint itself — the `<select>` popup, scrollbars, focus rings — which default
 * to a light styling that looks pasted-in over the dark theme.
 *
 * @module renderer/themes
 */

// Dashes distinguish potential attacks from solid selections. Both have a
// contrasting rim so the overlay survives light, dark and color-blind seats.
export const THEMES = {
  dark: {
    bgColor: 0x1a1a2e,
    borderColor: 0x181635,
    highlightColor: 0xffda48,
    highlightFrom: 0xfffcf0,
    candidateAttacker: 0xffffff,
    candidateTarget: 0xfffce9,
    candidateHalo: 0x231c42,
    uiBg: 'rgba(0, 0, 0, 0.5)',
    uiOverlayBg: 'rgba(0, 0, 0, 0.75)',
    /*
     * `uiPanelBg` is the OPAQUE panel surface, and opacity is the whole point:
     * `uiBg` and `uiOverlayBg` are translucent, so what a panel painted with
     * them really carries is the board pixel underneath, and the board is a
     * palette of bright seats. Measured over the worst of them the in-game
     * supply panel's own text ran 4.2:1 and its muted labels 2.6:1 in this
     * theme, and the daily/result eyebrows and the campaign chart 2.8:1 — all
     * short of their floor, none of it visible on a page-colored mock. A panel
     * that carries dense small text (SupplyStatus, the daily card, the match
     * report) takes this instead, and then reads the same over every seat.
     *
     * Near the page color rather than a new one: it is the same surface the
     * game already sits on, made solid, so the panels read as raised rather
     * than as a second palette.
     */
    uiPanelBg: '#12122a',
    uiText: '#ffffff',
    uiTextMuted: '#c9c9d6',
    uiAccent: '#e94560',
    /*
     * The logotype bevel: a face color plus the extrusion ramp the wordmark's
     * layer stack is built from (original-wordmark.svg's exact values). Identity rather
     * than decoration — the screen headline, the rail's current tab and the
     * settings heading are all lettered in it — but tokenized rather than
     * hardcoded, because the orange face only clears WCAG over a DARK ground:
     * on the light theme's pale scrim #ff9c00 measures 1.9:1 against ~4.5:1
     * needed at 15px. Display type owes only 3:1, so it gets its own, lighter
     * face and keeps more of the orange than the small sites can.
     */
    uiBevelFace: '#ff9c00',
    uiBevelFaceDisplay: '#ff9c00',
    uiBevelRim: '#ffff33',
    uiBevelEdge: '#c57900',
    uiBevelShade: '#875300',
    uiBevelDeep: '#4a2d00',
    uiBorder: '#555555',
    /*
     * The bordered-CONTROL edge. `uiBorder` is a hairline between surfaces and
     * measures ~2.5:1 on `uiPanelBg` in this theme (2.6:1 in the light one),
     * which is fine for a divider and short of the 3:1 WCAG 1.4.11 asks of a
     * control's own boundary. The share/post buttons and the name field on the
     * result panel are controls whose only visible edge IS that border, so they
     * take this stronger step (3.65:1 here, 4.15:1 light) instead. `uiBorder`
     * itself is deliberately unchanged: widening every panel edge to a control
     * boundary would redraw the whole game as boxes.
     */
    uiBorderStrong: '#6f6f6f',
    bodyBg: '#1a1a2e',
    /*
     * `uiDanger` is the theme's one error/danger color, kept apart from `uiAccent` (the
     * brand hue, which error banners reuse) so a "this is broken" mark never reads as
     * chrome. It is tuned per theme rather than shared: this dark coral only reaches
     * 3.2:1 on the light theme's panels, so the light entry is a deeper red that clears
     * AA there and still separates from the light accent's crimson (#220).
     */
    uiDanger: '#e5534b',
    uiScrim: 'rgba(16, 16, 32, 0.68)',
    uiInk: 'rgba(13, 13, 26, 0.92)',
    uiInkSoft: 'rgba(0, 0, 0, 0.55)',
    uiTableOcean: '#413f79',
    uiTableSurface: '#322f50',
    uiTableBase: '#23223e',
    uiTableMuted: '#c6c0de',
    uiTableAccent: '#d2bfff',
    uiTableGold: '#ffda55',
    uiTableRim: '#666088',
    colorScheme: 'dark',
  },
  light: {
    bgColor: 0xe8e8f0,
    borderColor: 0x302946,
    highlightColor: 0xffcd29,
    highlightFrom: 0xffffff,
    candidateAttacker: 0xffffff,
    candidateTarget: 0xffeda6,
    candidateHalo: 0x1a1a2e,
    uiBg: 'rgba(255, 255, 255, 0.85)',
    uiOverlayBg: 'rgba(240, 240, 245, 0.9)',
    /* The opaque panel surface; see the dark theme's note. A shade above the
       page so the panel edge reads without leaning on the border alone. */
    uiPanelBg: '#f4f4fa',
    uiText: '#1a1a2e',
    uiTextMuted: '#3f3f52',
    uiAccent: '#c0283d',
    /*
     * The bevel, cast down for the pale scrim: the face drops to a deep amber
     * that measures 5.0:1 at 15px (and 4.9:1 on the settings dropdown, the
     * darker of the two surfaces it lands on), the display face to one that
     * measures 3.5:1 — the lightest steps of this ramp that clear their floor
     * with room to spare. The extrusion steps down with the face so it still
     * reads as a shadow instead of dissolving into it; the rim light stays a
     * lit edge but becomes the wordmark's own #ff9c00, since pale yellow is
     * mush on a near-white ground while the identity orange is visible on it
     * and still clearly lighter than the face it lights.
     */
    uiBevelFace: '#935a00',
    uiBevelFaceDisplay: '#b57000',
    uiBevelRim: '#ff9c00',
    uiBevelEdge: '#6f4400',
    uiBevelShade: '#4a2d00',
    uiBevelDeep: '#241600',
    uiBorder: '#999999',
    /* The control edge, cast for the pale panel; see the dark theme's note. */
    uiBorderStrong: '#767676',
    bodyBg: '#e8e8f0',
    uiDanger: '#a92d1c',
    uiScrim: 'rgba(244, 244, 250, 0.7)',
    uiInk: 'rgba(250, 250, 253, 0.95)',
    uiInkSoft: 'rgba(255, 255, 255, 0.9)',
    uiTableOcean: '#c6daf5',
    uiTableSurface: '#fdfbff',
    uiTableBase: '#e9e5fb',
    uiTableMuted: '#544d6a',
    uiTableAccent: '#5d359e',
    uiTableGold: '#825000',
    uiTableRim: '#8882a3',
    colorScheme: 'light',
  },
};

/**
 * Get theme object by name, falling back to dark.
 * @param {string} name
 * @returns {typeof THEMES.dark}
 */
export function getTheme(name) {
  return THEMES[name] || THEMES.dark;
}
