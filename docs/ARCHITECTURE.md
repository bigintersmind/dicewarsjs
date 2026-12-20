# DiceWarsJS architecture

This document describes how the codebase is organized and how data flows through the system.

## Module layers

```
┌─────────────────────────────────────────────┐
│  UI (Preact)          Renderer (PixiJS)     │  What the player sees
│  src/ui/              src/renderer/          │
├─────────────────────────────────────────────┤
│  GameStore (Observable)                      │  Shared state
│  src/store/GameStore.js                      │
├─────────────────────────────────────────────┤
│  GameController (Orchestrator)               │  Game loop & input
│  src/controller/GameController.js            │
├─────────────────────────────────────────────┤
│  Game Engine (Pure Logic)                    │  No DOM, no rendering
│  src/engine/                                 │
├─────────────────────────────────────────────┤
│  Arena System (Bot SDK)                      │  Bot execution & tournaments
│  src/arena/                                  │
└─────────────────────────────────────────────┘
```

## Directory guide

| Directory         | Purpose                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/engine/`     | Pure game logic: state management, map generation, battle resolution, turn management. No DOM dependencies, so it runs in Node.js and the browser.                                                                                                                                                                                                                                                              |
| `src/renderer/`   | PixiJS draws the coast, batched land, hints, focus, selections, connection lines, dice and battle animation. The renderer reads the board and never mutates game state.                                                                                                                                                                                                                                         |
| `src/ui/`         | Preact components: title screen, game HUD, arena screen, tournament screen, replay viewer, leaderboard, `RulesModal` (the how-to-play card, store-driven like `QuitConfirm` and mounted outside the screen switch so it opens over any screen), and `BoardFocus` (the board's DOM focus target — one hidden button per live territory, whose names carry the board's state on the human's turn (#211 item 10)). |
| `src/store/`      | Observable GameStore with pub/sub. Shared by controller, renderer, and UI.                                                                                                                                                                                                                                                                                                                                      |
| `src/controller/` | GameController orchestrates the game loop (title -> map preview -> playing -> game over), handles human input, and drives AI turns. It also owns the board hints: one seam (`refreshCandidateHighlights`) derives the outlined territories from the engine's `getValidMoves` and publishes them as `store.candidateAreas`.                                                                                      |
| `src/arena/`      | Bot SDK: bot validation, sandboxed execution, match running, ELO ratings, tournament formats, replay serialization.                                                                                                                                                                                                                                                                                             |
| `src/ai/`         | Built-in AI strategies (example, default, defensive, adaptive, Strategist, Lookahead) using the legacy game object interface. Adapted for the arena via `legacyBotAdapter.js`.                                                                                                                                                                                                                                  |
| `src/audio/`      | Web Audio API sound manager with lazy loading.                                                                                                                                                                                                                                                                                                                                                                  |
| `src/utils/`      | Game configuration: map-size presets surfaced in the title screen, resolved to engine dimensions by the controller (`resolveMapSize`).                                                                                                                                                                                                                                                                          |

## Data flow: playing a game

### Setting up a game

`TitleScreen` restores the ordinary setup from `store.config`. A native
`SetupDialog` keeps the bot and luck draft in `CustomGameDialog` until Apply.
Closing it discards the draft. Preview map and AI vs AI call
`GameController.startNewGame`, which remembers the choices for Back. The
Daily Conquest tile opens a separate dialog with today's status and starts
the fixed challenge through `startDailyGame`.

The title uses its own artwork. `main.jsx` hides the canvas and detaches
Pixi's draw callback there, letting any remaining animation callbacks finish.
`TitleAttractMode` runs only on Arena, Tournament and Leaderboard. The
renderer resumes when a board becomes visible.

### Human player makes a move

```
Territory click or keyboard activation → GameController.handleTerritoryClick()
  → getValidMoves validates a source, then a target
  → getAttackPreview computes odds and supply changes without rolling
  → GameStore publishes attackPreview to the HUD and the map
  → compare another target, clear, or confirm the preview
  → Roll dice and reselecting the same target (rollOnReselect defaults to on) call confirmAttack
  → confirmAttack checks the board and selection and consumes the preview
  → engine.applyAction({ type: 'ATTACK', from, to })
  → GameStore publishes the result and the new state
  → dice settle below the board, then Pixi and the HUD reveal the outcome
  → refreshCandidateHighlights derives the next playable territories
```

`src/game/attackOdds.js` computes the probability of a strictly higher total.
Custom luck uses the distribution of the kept faces. The preview's supply
projection joins every distinct friendly component adjacent to the target
once and compares the resulting size with the existing largest group.
Inspecting that group temporarily hides the attack. Returning restores it.

`index.html` caps the canvas at the window bounds so Pixi's initial or
pre-rotation pixel width cannot enlarge the mobile viewport it measures.
`src/ui/fitViewport.js` limits the UI to the smaller of the canvas window and
the visible viewport as browser controls open and close. Pinch zoom preserves
the layout in CSS pixels. The canvas allows native panning and pinch zoom.
`canvasPointer.js` waits for touch release on the same store snapshot and
discards drags, multi-touch and cancelled gestures.

Map preview reserves room for its buttons before sizing the map. It shows
the human seat or the opening bot using the generated board's players and
turn order. The in-game logo opens `QuitConfirm`, which keeps the current
selection on cancellation. The playing screen takes over
with separate map and dice slots in `src/ui/tabletop.css`.
`GameRenderer` observes those boxes,
fits the occupied board bounds and reverses those transforms for input.
The renderer checks visible dice before the hex under them. A separate land
render group keeps static geometry out of updates to hints and dice.

### Timing and cancellation

The action and match journal advance on confirmation. `battleResult.before`
keeps the old immutable board available to the `visibleBoard` selector during
the roll. After awaiting an animation the controller checks the game generation
and board identity before repainting. An abandoned AI turn can release only its
own running guard. Returning from a replay restores the live map before spectating
resumes incremental drawing.

### AI player takes a turn

```
GameController advances to AI turn
  → GameController steps engine.runAI + applyAction one move at a time (its own loop, so each battle can animate)
  → AI function reads the legacy game view, returns one attack or ends its turn
  → engine applies each attack, then END_TURN
  → GameStore.setState(newState) after each step
  → Renderer animates battles
```

### Reinforcement (automatic at end of turn)

```
applyAction({ type: 'END_TURN' })
  → calculateReinforcements(state, playerId)
    → findLargestConnectedGroup() (this determines the count)
  → distributeReinforcements() (placed randomly on eligible territories)
  → advance to next player
```

### Daily Conquest and the campaign journal

Human games also keep a small campaign journal (`src/game/matchJournal.js`)
beside each resolved attack and end-turn transition. It consumes no RNG and
does not change engine state; the controller freezes it at the human's result,
including an early elimination, for the campaign report.

Daily Conquest (`src/game/dailyChallenge.js`) derives a versioned seed from the
UTC date and starts the game with a fixed setup kept outside the ordinary
setup config. The first completed attempt of a date is recorded locally as the
official result (`src/store/dailyRecords.js`); later attempts are practice.
A shared leaderboard accepts the game's replay, and the server re-simulates it
with the same engine and `ai_default` to derive the score itself
(`src/game/verifyDailyReplay.js`, deployed from `server/daily-leaderboard/`).
See [Daily Conquest](DAILY_CONQUEST.md) for the rules and contracts.

## Data flow: arena match

```
ArenaScreen selects bots → matchRunner.runMatch({ bots, seed })
  → createGame(config) (generates map with seed)
  → for each turn:
    → createBotState(state, playerId) (sanitized view)
    → botFn(botState) → { from, to } or null
    → validateMove(move, botState) (check legality)
    → applyAction(state, { type: 'ATTACK', from, to })
  → returns MatchResult with winner, stats, placements
  → ELO ratings updated via updateEloRatings()
```

## Key design decisions

- **Engine is pure**: No DOM, no rendering, no side effects. All state transitions go through `applyAction()`, which returns a new state object.
- **Deterministic**: Games are seeded. The same seed produces the same map and the same RNG sequence, which is what makes replays possible.
- **Bot sandboxing**: Bots receive a frozen `BotState` with only observable information. They cannot access or mutate the engine state directly.
- **Store as bridge**: GameStore is the single source of truth between the controller (which mutates state) and the renderer/UI (which reads state).

## For more detail

- [Modernization Roadmap](MODERNIZATION_ROADMAP.md): project history and phase-by-phase plan
- [Bot Guide](BOT_GUIDE.md): how to write a bot
- [Game Rules](GAME_RULES.md): how the game works
