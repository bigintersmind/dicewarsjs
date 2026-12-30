# CLAUDE.md

Guidance for Claude Code, and for other agents through the `AGENTS.md` symlink, working in this repo.

DiceWarsJS is a turn-based strategy game on a hex grid. It uses Vite, Vitest, PixiJS v8 and Preact on top of a pure `src/engine/`.

## Commands

Use Node.js 22.13 or newer in the 22.x series and run `npm ci` for a fresh install.

```bash
npm run dev             # Vite dev server on port 3000
npm run build           # npm run preview serves dist/. Add -- --sourcemap to debug a build.
npm test                # full Vitest suite, behind a machine-wide lock (see Testing)
npx vitest run <path>   # only the tests for the area you changed
npm run test:coverage   # coverage, with per-directory thresholds in vite.config.js
npm run lint            # ESLint 10 includes JSX support (lint:fix applies fixes)
npm run format:check    # prettier --check . as CI runs it (format writes)
```

Bot tooling: `arena` (one seeded ELO ranking), `arena:sweep` (multi-seed mean win%/ELO with 95% CIs), `new-bot`, `validate-bot`, `benchmark-bot`, `tournament` (the playable field; persists ELO and the leaderboard). ML scripts are under [ML bot pipeline](#ml-bot-pipeline).

**Before calling a task done**, `npm run format:check`, `npm run lint`, `npm run build` and `npm test` pass, and `npm run test:coverage` stays above the thresholds in `vite.config.js`. New behavior comes with tests. For changes under `ml/`, also run `ruff check . && REQUIRE_ONNX=1 python -m pytest` from `ml/` in its virtualenv (setup in `ml/README.md`). The default suite includes a 36-game checkpoint smoke test. Run `CURVE_ACCEPTANCE=1 npx vitest run tests/scripts/strengthCurveE2E.test.js` for the full 810-game strength regression check.

## Architecture

`docs/ARCHITECTURE.md` has the layer diagram and data flows. The entry point is `src/main.jsx`, loaded by `index.html`.

- `src/engine/`: pure rules (`createGame`, `applyAction`, `getValidMoves`, `runAI`). Use `isValidAttack` to check a single pair. No DOM; runs in Node and the browser. `applyAction` returns a new state and never mutates the old one.
- `src/ai/`: built-in bots, `aiConfig.js` (the picker registry), `difficultyModes.js` (Standard/Hard/Epic lineups, validated against the picker at import; Custom is UI-only).
- `src/arena/`: headless bot SDK. `competitiveRoster.js` (ordered bot metadata), `competitiveBots.js` (per-bot loaders for the playable field), `builtInBots.js` (full CLI field, Node only), match and tournament runners, `elo.js`, custom-bot compiling and validation, the replay format, `encodeObservation.js`. `recordTrajectory` retains compact actions. Request `onStep` for live observations or rebuild them with `trajectoryFromReplay`.
- `src/controller/`: `GameController.js` runs the loop (title → mapPreview → playing → gameOver), human input and step-by-step AI turns. Also `KeyboardController.js`, `canvasPointer.js`, `TitleAttractMode.js`.
- `src/store/GameStore.js`: observable store (shallow-merge `setState`, error-isolated subscribers) shared by the controller and UI. The renderer never reads it: `main.jsx` and the controller push changes in. Use `useGameStore(store, s => [s.first, s.second])` for a fixed tuple of related state values. Selectors read only the store.
- `src/renderer/`: PixiJS (`GameRenderer`, `HexGridRenderer`, `DiceRenderer`, `BattleAnimation`, `themes.js`). `src/ui/`: Preact screens and HUD, routed by `App.jsx`. `src/audio/SoundManager.js`: Web Audio, lazy `AudioContext`.
- `src/game/` + `server/daily-leaderboard/`: Daily Conquest (`docs/DAILY_CONQUEST.md`). `createDailyChallenge` replaces a board that would end before the human's first turn, and no other: hard boards stay. The leaderboard is a Cloudflare Worker + D1, live on dicewars.cc and off in builds without `VITE_DAILY_LEADERBOARD_URL`. It replays every post with its own copy of the rules, so before merging a change to `src/engine/`, `ai_default` or the other files under "Deploy order" in its README, deploy the Worker or it rejects honest games. If its `schema.sql` changed, run `npm run migrate` there first.
- `src/game/accounts.js` + `src/ui/AccountDialog.jsx` + `server/accounts/`: optional accounts (Better Auth on a Worker + D1), off in builds without `VITE_ACCOUNTS_URL` (repository variable `ACCOUNTS_URL`). They aren't linked to the leaderboard yet. Only the paths in the Worker's `ROUTES` are reachable: extend that list, never expose Better Auth's own endpoints. Change `public/privacy.html` in the same commit as anything new that is stored.
- `bots/`: sample bots, which `npm run new-bot` copies. Nothing loads the folder by itself: the game and the daily tournament run only the bots in `src/ai/`, and the suite names the four templates it plays. `ml/`: Python trainers.

## Bots

Hand-written bots in `src/ai/` use the legacy game-object interface: they attack by setting `game.area_from` and `game.area_to`, and return 0 to end the turn. The policy bots (`ai_bc`, `ai_ppo` and the personas built by `makePolicyBot.js`) and arena bots use the interface in `docs/BOT_GUIDE.md`: `(state) => { from, to } | null`. Randomness comes only from `game.random()` / `state.random()`, a seeded per-decision stream; `Math.random` breaks same-seed reproducibility (#151).

Two registries hide bots independently, and the sets differ on purpose: `hidden` in `src/ai/aiConfig.js` keeps a bot out of the game-setup picker, and `hidden` in `src/arena/competitiveRoster.js` keeps it off the competitive surfaces (arena, tournament, leaderboard).

- **Picker and competitive surfaces**: the self-play personas `ai_conqueror` (the strongest net head-to-head), `ai_blitz` and `ai_survivor`, which lead the Epic lineup (`docs/ml-bot/PERSONAS.md`); `ai_lookahead` (the strongest hand-written bot), `ai_strategist`, `ai_adaptive`; `ai_default` (the original game's AI, and every seat of the Hard lineup and Daily Conquest). Personas are tagged `persona`, which keeps them out of the `ppo:gate` reference field.
- **Picker only**: `ai_defensive`, `ai_example`. Defensive also plays in attract mode (`ATTRACT_BOT_IDS`). At 4 and 7 players both beat `ai_default`, so neither makes those lineups easier.
- **Picker only, and not in `BUILT_IN_ROSTER`**: `ai_hothead`, `ai_reckless` and `ai_brawler` (`riskTakers.js`), the default Standard lineup. They are weak because they attack up to two dice short. Don't weaken a bot by making it pass early: games stall into draws. `difficultyModes.test.js` plays whole games to check that Standard stays easier than Hard.
- **Hidden, dev/eval only**: `ai_expectimax` (the ML search baseline; usable by name from the CLI), `ai_bc` (a behavioral clone of Lookahead), `ai_ppo` (frozen v2 weights; the baseline seat in the `ppo:gate` field, whose default bar is `ai_lookahead`).

## UI and controller rules

`docs/ARCHITECTURE.md` describes how setup, moves, the board, bot screens and replays work. Keep these rules when changing them.

- **Game setup.** `CustomGameDialog` commits its bot and luck draft only on Apply. Daily Conquest keeps its fixed setup out of `store.config`. Map preview reads the seat, turn order and luck from the generated game.
- **First game opens with the human.** Until a finished game sets the stored `playedBefore` flag, `createBoard` in `GameController` rerolls the seed (up to 100 boards) until seat 0 leads `turnOrder`. Start and New map must both go through it. Never reroll a given seed (Daily, Try again) or a spectator game.
- **Reinforcing seat** (#252): `endTurn` publishes the next turn before the dice land, so read `store.reinforcingPlayer`, not the current seat, for whose dice are landing. A route that ends or abandons the match must clear it (`ABANDONED_MATCH_STATE`).
- **Legal moves** come from the engine's `getValidMoves`, for hints, board labels and tab stops alike. Only `GameController.refreshCandidateHighlights()` sets the hints (`store.candidateAreas`).
- **Attack preview.** Previewing consumes no RNG and writes no history. `confirmAttack()` is the only path that submits a human attack: Roll dice calls it, and so does reselecting the target while `rollOnReselect` is on. A first press also calls it when `attacksOnFirstPress` allows: by default only for a mouse, which sees the odds on hover (`oneClickAttack`). Hover odds live in `store.hoverPreview`, never `attackPreview`, so the mouse can't move Tab stops or trigger announcements. Keyboard activation passes no pointer type and always previews. Escape, Clear, water and pressing the selected source again all go through `cancelSelection()`, which closes an open `supplyGroup` first and keeps the preview behind it. Territory presses do nothing while the group is up.
- **Refused presses.** `rejectPress` writes a new `store.rejectedPress` object each time, so `useAnnouncer` speaks a repeat. It leaves the selection alone and plays no sound: `fail` means a lost roll.
- **Board input.** In `canvasPointer.js`, touch acts only on a completed tap that began on the same store snapshot. With Settings open, the outside press must reach the controller before the dropdown closes, so it can't confirm an attack.
- **Board layout.** Screens pass their map slot to `setBoardViewport`, and the HUD passes its dice slot to `setRollViewport`. Lay out from the actual CSS boxes and hit-test with the same transforms. The engine commits an attack on confirmation, so anything shown during the roll reads `visibleBoard`.
- **Dice art.** `scripts/render-dice.py` renders the logo, board and site icons (commands in `docs/ARCHITECTURE.md`). Keep sheet columns in seat order and draw through `stackArt.js`. `stackLayout.js` picks one size and position per board, whatever the current counts and owners. Navigate by the fixed bases, but draw routes from the visible piece centers.
- **Overlay clears.** Mid-game, use `clearSelectionHighlights()`, which keeps keyboard focus. Use `clearHighlights()` only when leaving play, and clear `store.focusedAreaId` with it.
- **The board is real DOM.** `BoardFocus` renders one visually hidden button per live territory in a `role="application"` group, and `store.focusedAreaId` mirrors DOM focus. During a preview, Tab moves from the target straight to Roll dice. `KeyboardController.js` owns the arrows, E and Escape, and defers to dialogs and Settings.
- **Route-change focus**: a screen reached through a control that unmounts with the old screen focuses its own primary control once, on mount, with `focus({ preventScroll: true })`. GameOverScreen uses a plain `focus()`, so its card scrolls the button into view on short screens, and waits if the rules card or the daily standings are open. The playing screen places no focus.
- **Mounted outside the screen switch**: `RulesModal` (its capture-phase Escape runs before QuitConfirm's), `DailyStandingsDialog` (hidden while one of its games plays) and `ScreenReaderAnnouncer` (the only `role="status"` region). `useAnnouncer` resets to `''` off the game screens, or an identical line in the next game would go unspoken. Wrap a line that can repeat in `fresh()`. While the human plays, a battle between bots is announced only if it eliminates a seat. A spectator hears every battle.
- **Theming**: DOM components use the `var(--ui-*)` variables that `applyThemeVars.js` writes. They never call `getTheme`.
- **Touch targets**: compact controls are at least 40px tall and primary ones 44px (Roll dice, End turn and the replay buttons may drop to 40px in compact layouts); `tests/ui/touchTargets.test.js` pins the main ones. Keep a selector's `@media (pointer: coarse)` `min-height` as its last `min-height` in the sheet. A later rule with the same specificity overrides it, even inside a layout media query: that is how Clear shrank to 36px on landscape phones.
- **Bot screens.** Setup and badges import only the data in `competitiveRoster.js`, never the engine, bots or weights. Give visible bots dynamic loaders in `competitiveBots.js` so only seated bots are fetched (#223; `ai_default` ships in the main bundle, because `dailyChallenge.js` imports it), and bind hidden bots in `builtInBots.js`.
- **Replays.** The viewer never runs bots, and `sharedReplay.js` validates a copied recording before playback. `BotHub` stays mounted and hidden during its replay so Back can restore focus, scroll, sort and results. `ReplayViewer` claims Escape, or the press that brings the daily standings back would also close them. A daily recording gives its board away, so the Worker withholds it until the board's UTC day is over. Keep that check on the server: a private window gets around one in the game.
- **Attract mode**: only heuristic bots (`ATTRACT_BOT_IDS`) play behind the bot screens. The title hides the canvas through `GameRenderer.setRendering`. Leave the ticker running so pending animations finish.
- **Luck handicap** (#179): `config.luck` applies only under the Custom difficulty, which `resolveLuck` enforces. `luckToHandicap` turns it into the engine's `config.handicap = { playerId, level } | null`: the human rolls `level` extra dice and drops the lowest `level`, attacking and defending. Spectator, attract, arena and tournament games never get one. `rejectMap` (New map) must rebuild it or it is lost.

## ML bot pipeline

`docs/ml-bot/` is the source of truth; read `README.md` first, then PLAN, DECISIONS, LOG, RESULTS. When editing: append to DECISIONS.md and RESULTS.md; prepend to LOG.md after its header (newest first); record a persona kill-gate outcome as an `_(Outcome YYYY-MM-DD: …)_` note on its §10.8 bullet in PERSONAS.md.

- **Trainers**: `ml/` holds `dicewars_bc` (behavioral cloning) and `dicewars_ppo` (PPO league), with their own `pyproject.toml`, `requirements.txt` and `ml/tests/` (pytest). Train on the GPU box `shodan`; a CPU box is fine for the dev loop.
- **Pipeline**: `npm run selfplay` (JSONL corpus) → `encode-corpus` → train in `ml/` → export with `dicewars_bc.export_weights`. The PPO loop runs on `ppo:env-server`. `ppo:gate` measures strength, `ppo:curve` scores a run's whole `eval/` stream (`STRENGTH_CURVE.md`), and the `behavior:*` scripts measure how a bot plays differently (`EVAL_HARNESS.md`; the kill gate for persona retrains).
- **Shipped weights**: `bcPolicyWeights.js`, `ppoPolicyWeights.js` and one `<persona>PolicyWeights.js` per persona, in `src/ai/`, run by the pure-JS forward pass in `bcForward.js`. `competitiveBots.js` loads `makePolicyBot.js` and the selected model. The ES module worker reuses the same model URLs. Inference sizes the input to the live board, including the sentinel at row 0. Training uses an explicit fixed height. The evaluation helper in `ai_bc.js` also loads the BC baseline. The named export commands overwrite repository files. To compare a trial while keeping the frozen PPO seat, follow §5 of `scripts/shodan/RUNBOOK.md`. Exports are packed (base64 Float32, decoded by `unpackPolicyWeights.js`), so a packed export must target `src/ai/` or it fails. Pass `--no-packed` for a trial export elsewhere (league snapshots are already unpacked). Repack a module with `python -m dicewars_bc.export_weights --repack-js <file.js> --out <file.js>`.
- **Long runs on shodan**: follow `scripts/shodan/RUNBOOK.md`. Launch only through a Task-Scheduler-owned `wsl.exe`; `nohup` or `&` over SSH is reaped when the WSL2 VM idles out (logs stop at step 0, no error, `uptime` resets). Afterwards run `schtasks /Delete /TN <name> /F`, or the AtStartup trigger relaunches the finished run on reboot. (`Unregister-ScheduledTask -Confirm:$false` fails over SSH: `$false` arrives as `\False`.)
- **Mid-run probes**: runs launched with `ppo-train.sh` export gate-ready weights to `ml/runs/<run>/eval/` every `EVAL_EVERY` steps (default 1M). Gate one locally (about 8 min on a Mac): `npm run ppo:gate -- --weights <f>.weights.js --fixture <f>.fixture.json --name <NonColliding>`.

### JS ↔ Python contracts

- **Observation encoding** (`src/arena/encodeObservation.js` + `ENCODING_VERSION` + the corpus `manifest.json`): a change to feature columns or their order bumps `ENCODING_VERSION` and lands in the same commit as the trainer change. Since v3 changes are append-only; existing columns never move or renormalize. JS inference accepts any `SUPPORTED_ENCODING_VERSIONS` stamp (older nets ignore the new tail columns); the Python trainer accepts only the current version.
- **PPO frame header** (`scripts/lib/obs-frame.mjs` ↔ `HEADER_STRUCT` in `ml/dicewars_ppo/constants.py`) is separate from the observation tensor. Reward-only signals go in the header, which the net never sees; `HEADER_STRUCT_SHAPED` (behind `--reward-shaping`) deliberately doesn't bump `ENCODING_VERSION`, which would trip the weights' version guards. Header changes still need the JS emitter and Python parser in one commit.

## Testing

- Vitest runs with `globals: true` in the `node` environment. A test that touches `document`, `window`, `localStorage`, canvas or a Preact render must start with `// @vitest-environment jsdom`, or it fails with `X is not defined`.
- Legacy game mock: `tests/mocks/gameMock.js`. Data fixtures: `tests/fixtures/`. UI and renderer fixtures sit beside their tests. Helpers: `tests/helpers/` (e.g. the WCAG contrast helper `contrast.js`; `cssSheets.js`, which parses `src/ui/*.css` for the touch-size, theme-variable and contrast pins; `fixedColorPairs.js`, the fixed-colour rules those pins measure). Run `npm run test:benchmark` for the bots in `BUILT_IN_ROSTER` (not the Standard risk-takers) outside coverage. The suite runs the four PPO socket checks.
- The controller clears a roll and then writes its next state (the next attack, the end of the turn or game over) with no `await` between, so Preact renders both writes as one update. A win is the exception: `triggerGameOver` awaits the celebration first, unless reduced motion is on. A test of a hook or component that reacts to `battleResult` must make both store writes inside one `act()`. Settling each attack in its own `act()` renders a state the real game never shows, and missed the announcer dropping every bot attack (#244).
- Several full-suite runs at once can exhaust RAM. Each run is capped at 50% of cores (`maxWorkers`), and `npm test` / `npm run test:coverage` queue on a machine-wide lock (`scripts/test-lock.sh`). Subagents don't run the full suite; they run `npx vitest run <path>` or the `game-test` skill, and the main agent runs `npm test` once at the end.

## Conventions and gotchas

- Imports use relative paths; there are no path aliases. Validate inputs at boundaries and surface errors instead of swallowing them. Commits follow conventional commits (`feat:`, `fix:`, `docs:`, ...). Update the relevant doc, and this file, when workflow or architecture changes.
- **Hosting**: every push to `master` goes live. `deploy.yml` publishes `dist/` to GitHub Pages at the root of https://dicewars.cc/, so Vite keeps its default base `/`. The custom domain is set in the repo's Pages settings (an Actions deploy ignores a `CNAME` file); DNS is at Squarespace.
- **Visit counts**: the deploy passes the repository variable `WEB_ANALYTICS_TOKEN` to `scripts/lib/web-analytics.mjs`, which adds the Cloudflare Web Analytics tag. Without the variable, a build has no tag. Read the numbers in the Cloudflare dashboard under Web Analytics.
- **Game counts**: `src/game/gameStats.js` watches the store and reports games started, finished, quit and watched to the `server/game-stats/` Worker, which keeps daily totals in D1. It is off unless `VITE_GAME_STATS_URL` is set (repository variable `GAME_STATS_URL`). `npm run stats` prints the totals. The Worker imports its event and mode names from that file, so deploy the Worker first when adding one.
- **Worker rate limits**: count callers with `networkOf()` (`server/network.js`), never by the raw `CF-Connecting-IP`. One IPv6 connection usually has a whole `/64`, so it can dodge a limit counted per address.
- **Better Auth** is a pinned root dev dependency that only `server/accounts/` and its test import. Its security fixes need a prompt bump and a Worker deploy (steps in that folder's README).
- **Pre-commit**: husky runs lint-staged (`eslint --fix` + `prettier --write` on staged JS; `prettier --write` on JSON/MD/YAML). It has occasionally left a Markdown file unformatted; if CI's `format:check` flags one, run `npx prettier --write <file>`.
- **Line width** is Prettier's `printWidth: 100`, with deliberately no ESLint `max-len`. Prettier doesn't reflow comments, so don't hand-wrap them to 100.
- **Worktrees.** The SessionStart hook shares the main checkout's `node_modules` only when both lockfiles match. Before any install in a linked worktree, run `if [ -L node_modules ]; then unlink node_modules; fi` from its root. Even `npm ci` can delete files through the shared link. Run `npm ci` for an independent install.
- **Fork**: `upstream` is chrisraff/dicewarsjs, and `gh` can default to it in a fresh clone. Pass `--repo bigintersmind/dicewarsjs` when creating PRs.
- **`gh pr merge --delete-branch`** from a worktree merges, then fails local cleanup (`'master' is already used by worktree`). Confirm with `gh pr view <n> --json state`, then `git push origin --delete <branch>`, `git worktree remove <path>`, `git branch -D <branch>`, `git pull --prune` on master.
