/**
 * Map Preview
 *
 * The board is generated and shown; this is the action dock underneath it.
 * Three verbs, three weights — PLAY (the title's START button, continued),
 * NEW MAP (its smaller sibling: reroll the board at the same setup) and a
 * muted ← BACK to the title/setup screen (#180 — the preview is otherwise a
 * dead end: the mode rail is deliberately not mounted here, see App's
 * `showRail`). A small eyebrow names the setup you'd be going back to change.
 *
 * Playtest feedback drove the shape: the earlier "Play this board? YES / NO"
 * gate didn't tell you NO meant "another board", and the way back was tacked
 * on the end of the row as an afterthought.
 *
 * @module ui/MapPreview
 */

import { useEffect, useRef } from 'preact/hooks';
import { useGameStore } from './hooks/useGameStore.js';
import { CHROME_CSS, MENU_STYLE } from './menuChrome.jsx';
import { DIFFICULTY_MODES } from '../ai/difficultyModes.js';
import { LUCK_LEVELS } from '../utils/config.js';
import { formatDailyDate } from '../game/dailyChallenge.js';

// Reserve the controls first. The map starts square and takes a fifth of any
// extra height. That keeps the buttons near the land on tall phones and lets
// ResizeObserver see the map move when a browser toolbar comes and goes.
const PREVIEW_CSS = `
.dw-preview {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 56px clamp(8px, 2.5vw, 24px) max(20px, env(safe-area-inset-bottom));
  gap: clamp(12px, 2.5vh, 24px);
}
.dw-preview-map {
  width: 100%;
  flex: 0.2 1 100vw;
  min-height: 0;
}
.dw-preview-dock {
  display: flex;
  flex-direction: column;
  align-items: center;
  flex: none;
  width: 100%;
  gap: 0.5rem;
}
.dw-preview-actions {
  display: flex;
  justify-content: center;
  align-items: center;
  flex-wrap: wrap;
  gap: clamp(6px, 2vw, 16px);
  pointer-events: auto;
}
.dw-preview-actions button {
  min-height: 44px;
  white-space: nowrap;
}
.dw-preview-actions .dw-opt {
  padding-inline: clamp(4px, 5vw - 12px, 12px);
  font-size: 1rem;
}
@media (max-height: 480px) and (orientation: landscape) {
  .dw-preview { padding-block: 8px max(12px, env(safe-area-inset-bottom)); gap: 8px; }
  .dw-preview-map { width: calc(100% - 88px); }
}
`;

const STYLE = {
  warnings: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '0.25rem',
    maxHeight: 'min(20vh, 9rem)',
    overflowY: 'auto',
    pointerEvents: 'auto',
    width: '100%',
  },
  /*
   * The overlay fill, not a fixed black: this banner is the only place a
   * community bot's failure to load is announced, and `--ui-text` over 60%
   * black measured 2.6:1 in the light theme — navy on charcoal (#220). The
   * overlay token is the same near-opaque backing the game-over screen uses,
   * and clears 4.5:1 in both themes.
   */
  warning: {
    fontFamily: 'sans-serif',
    fontSize: '0.95rem',
    color: 'var(--ui-text)',
    background: 'var(--ui-overlay-bg)',
    padding: '0.35rem 0.75rem',
    borderRadius: '6px',
    borderLeft: '3px solid var(--ui-accent)',
    maxWidth: '90%',
    overflowWrap: 'anywhere',
  },
  eyebrow: {
    ...MENU_STYLE.eyebrow,
    marginBottom: 0,
    textAlign: 'center',
    textWrap: 'balance',
  },
  play: {
    ...MENU_STYLE.heroBtn,
    paddingInline: 'clamp(1rem, 20vw - 3rem, 2.8rem)',
  },
  newMap: {
    ...MENU_STYLE.heroSecondaryBtn,
    paddingInline: 'clamp(0.5rem, 10vw - 1.5rem, 1.3rem)',
  },
};

/** "Medium" → "medium map"; unknown/missing sizes are simply left out. */
const mapSizeLabel = mapSize => (typeof mapSize === 'string' ? `${mapSize} map` : null);

/** Preset name, or "custom" for a hand-picked lineup; anything else is left out. */
const difficultyLabel = difficulty =>
  DIFFICULTY_MODES[difficulty]?.name.toLowerCase() ?? (difficulty === 'custom' ? 'custom' : null);

/**
 * "lucky" / "very lucky" (#179) — the name of the rung the *engine* is playing,
 * read off the game's own `config.handicap`, not the remembered preference.
 *
 * They differ: the controller stores the picked rung even for an AI-vs-AI game,
 * which has no human seat and so derives `handicap: null`. Reading the store's
 * `config.luck` there would label a spectator board "very lucky". A null
 * handicap is left out like the sibling labels' unknowns — but a level the
 * ladder can't name is NOT: the engine accepts more levels than the ladder
 * names, and omitting an active handicap would print a line identical to a
 * fair game's, a false claim rather than a missing detail.
 *
 * @param {{ level: number } | null} [handicap] - GameState.config.handicap
 */
const luckLabel = handicap => {
  if (!(handicap?.level >= 1)) return null;
  const level = LUCK_LEVELS.find(entry => entry.id === handicap.level);
  return level ? level.name.toLowerCase() : `luck level ${handicap.level}`;
};

/**
 * "7 players · medium map · custom · lucky" — what ← BACK takes you to change
 * (a handicapped game is always a Custom one: the presets play fair dice).
 * Rendered uppercase by the eyebrow style, so it's authored in plain case for
 * screen readers.
 *
 * The luck part comes from the engine's resolved handicap rather than `config`,
 * so a printed rung always describes *this game* (see luckLabel).
 *
 * @param {Object} [config] - StoreState.config (players, map size, difficulty)
 * @param {{ level: number } | null} [handicap] - GameState.config.handicap
 */
export function describeSetup(config = {}, handicap = null) {
  const parts = [
    Number.isInteger(config.playerCount) ? `${config.playerCount} players` : null,
    mapSizeLabel(config.mapSize),
    difficultyLabel(config.difficulty),
    luckLabel(handicap),
  ].filter(Boolean);
  return parts.join(' · ');
}

/**
 * @param {Object} props
 * @param {Object} props.store - GameStore: the setup summary and bot-load notices
 * @param {(element: HTMLDivElement | null) => void} [props.boardRef] - Map slot for Pixi
 * @param {() => void} props.onAccept - PLAY: start the game on this board
 * @param {() => void} props.onReject - NEW MAP: regenerate at the same setup
 * @param {() => void} [props.onBack] - ← BACK: return to the title/setup screen.
 *   Omitted only in isolated renders; App always supplies it.
 */
export function MapPreview({ store, onAccept, onReject, onBack, boardRef }) {
  const warnings = useGameStore(store, s => s.aiLoadWarnings);
  const config = useGameStore(store, s => s.config);
  const daily = useGameStore(store, s => s.dailyChallenge);
  // The engine's own resolved handicap — the game being previewed, not the remembered pick.
  const handicap = useGameStore(store, s => s.gameState?.config?.handicap ?? null);
  const playRef = useRef(null);

  /*
   * Move focus to PLAY on arrival: the title's START was the last thing the
   * player activated, so Enter/Space carries straight through to the game.
   * Mouse users see no ring — :focus-visible only lights up after keyboard
   * input — and there is nothing to scroll here.
   */
  useEffect(() => {
    playRef.current?.focus({ preventScroll: true });
  }, []);

  /*
   * Escape is the keyboard twin of the BACK button. KeyboardController stays
   * out of it — that one only acts while `screen === 'playing'`.
   *
   * Listening on `window` rather than `document` is deliberate: the settings
   * dropdown's Escape handler sits on `document`, i.e. strictly earlier in the
   * bubble path, and stops the event there while the dropdown is open — so
   * Escape closes the dropdown without also throwing the player back to the
   * title. `defaultPrevented` is honored too, for any consumer that only
   * cancels the event.
   */
  useEffect(() => {
    if (!onBack) return undefined;
    const handleKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      onBack();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onBack]);

  /*
   * A daily names itself instead of the remembered setup — and says so when the
   * scored attempt is already spent, because the board looks identical either
   * way and this is the last screen before you commit to playing it again.
   */
  const setup = daily
    ? [
        `Daily Conquest · ${formatDailyDate(daily.date)}`,
        describeSetup(daily),
        daily.practice ? 'Practice run · not scored' : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : describeSetup(config, handicap);

  return (
    <div className="dw-preview">
      {/* .dw-btn / .dw-opt live in the shared chrome stylesheet; no menu screen
          is mounted here, so the preview carries its own copy (duplicate mounts
          are harmless — identical rules). */}
      <style>{CHROME_CSS + PREVIEW_CSS}</style>
      <div className="dw-preview-map" ref={boardRef} aria-hidden="true" />
      <div className="dw-preview-dock">
        {warnings && warnings.length > 0 && (
          <div style={STYLE.warnings} role="alert" tabIndex={0}>
            {warnings.map(message => (
              <div key={message} style={STYLE.warning}>
                ⚠ {message}
              </div>
            ))}
          </div>
        )}
        {setup && <div style={STYLE.eyebrow}>{setup}</div>}
        <div className="dw-preview-actions">
          {onBack && (
            <button
              type="button"
              className="dw-opt"
              onClick={onBack}
              aria-label="Back to setup"
              title="Back to setup (Esc)"
            >
              ← BACK
            </button>
          )}
          <button
            type="button"
            className="dw-btn"
            style={STYLE.play}
            onClick={onAccept}
            ref={playRef}
          >
            PLAY
          </button>
          {!daily && (
            <button
              type="button"
              className="dw-btn"
              style={STYLE.newMap}
              onClick={onReject}
              title="Generate another board with the same setup"
            >
              NEW MAP
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
