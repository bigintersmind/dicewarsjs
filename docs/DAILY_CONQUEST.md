# Daily Conquest

Daily Conquest puts you on a small map against three Balanced bots, the same opponents as Hard mode. Open **Daily Conquest** on the home screen and choose **Play daily** to preview the board. Everyone running the same game version gets the same starting board, turn order and dice for that UTC date. A new board arrives at **00:00 UTC**.

## One scored attempt

Your **first completed attempt** on a date is the one that counts. A win, an elimination, or a turn-limit draw completes an attempt. Quitting or refreshing before the result leaves the attempt unfinished. Spectating after elimination and watching a replay change nothing.

After that, the same board stays open for **practice**. **Practice** in Daily Conquest and **Practice again** on the result screen replay today's board as often as you like. Practice runs are counted but never change the scored result, and they cannot be posted to the leaderboard.

The scored attempt is remembered per browser. Clearing site data, a private window, or another device starts the day over. If two tabs play the same board at once, the first to finish is the scored one and the other is recorded as practice, whatever it was told at the start. The leaderboard's own guard against repeat posting is a small per-network daily cap, so a determined player can still practice elsewhere first. That tradeoff is deliberate: posting needs no account.

## Same dice, on purpose

The board's seed fixes the map, the turn order and the whole sequence of dice. Two players who make the same moves see the same rolls, and the opponents, who are deterministic, respond the same way. Nobody tops the leaderboard because of better dice. Different moves lead to different rolls from that point on, so repeating a board does not guarantee the same battles after different decisions.

## Difficulty and winning openings

**1/5 is the easiest, 5/5 the hardest.** The home tile shows the difficulty before your first game. Open it to see how often bots won from your seat. The rating also appears in the preview, beside the board on larger screens, and in the result, shared score and standings. It measures how often a mix of strategies beat this particular board. Your own chances depend on how you play.

From **January 1, 2027 UTC** you always move first. Before a board makes the calendar, bots play 64 games in your seat with the same map, dice and three opponents you'll face. They have to win at least 16 times, including at least four wins between Adaptive and Balanced. At least two different first decisions must lead to wins. If the board falls short, we try another seed.

| Difficulty | Bot wins out of 64 |
| ---------- | ------------------ |
| 1/5        | 36–64              |
| 2/5        | 31–35              |
| 3/5        | 27–30              |
| 4/5        | 22–26              |
| 5/5        | 16–21              |

The six leaderboard dates from December 26 through 31, 2026 keep their original seeds and turn orders. We rated those boards too, including two below the new minimum. On December 29 the first opponent took four of the player's five territories. The test bots opened all 64 games with the same attack and won 9. On December 30 they won 4 of 64. Both rate 5/5.

## Score, streak and sharing

The score is **your turns**: a turn counts when you first attack or end it, and a victory during an attack includes that final turn.

Your **streak** is the number of consecutive UTC dates with a scored attempt, ending today or, if you have not played yet today, yesterday. Wins are not required to keep a streak. Only the newest 30 dates are kept on this browser, so a streak reads at most 30 days and the standings can't mark your older wins.

**Copy result** on the result screen produces a short, spoiler-free text for sharing:

```
Dice Wars Daily · Jan 1, 2027 · Difficulty 2/5
Won in 10 turns · 40/49 attacks won
Streak: 3 days
https://dicewars.cc/
```

**Share** appears on devices that offer a native share sheet.

## Leaderboard

Each day's leaderboard ranks scored **wins** by fewest turns; ties go to the earlier post. Losses and draws can be posted too and count toward the day's totals. Post from the result screen with a display name (1–16 characters, no account). If you leave without posting, or the post fails, **Daily Conquest** on the home screen offers the same run, labelled with its date, until its board closes. Only your latest scored run is kept for this. Open **Daily Conquest** on the home screen to see the top three and the day’s totals when the leaderboard is enabled. **Daily standings** at the foot of the home screen, **Full standings** in that dialog and **Standings** on the result screen all list up to 50 wins for one board and mark yours. The arrows step through the days, earlier on the left and later on the right as in a calendar. Where the dialog is wide enough, each shows the date it leads to. The menu between them jumps to any board, back to the first one on December 26, 2026. The **Bot leaderboard** link is separate: it ranks the bots.

**Watch** in those standings plays back the top three wins of any past board. Everyone gets the same dice, so a replay gives its board away. The server therefore holds each day's games back until 00:00 UTC, when that board can no longer be started. A win posted before the server kept recordings has no **Watch** button.

The server never trusts a claimed score. A post is the game's replay, and the server rebuilds the game from the daily seed, replays your moves through the same engine, runs the same opponents itself, and derives the result. A replay with an illegal move, altered opponent moves, a different board, or an unfinished game is rejected. Posting is open for the current and previous UTC date.

Stored per post: display name, result, turn count, attack counts, a salted, per-day hash of the network address, used for the daily caps (a few posts and a bounded number of requests per network per day) and to recognise the same player re-posting the same game, and a hash of the game itself (board and moves). For a win, the server also keeps the board and the moves so that others can watch it. A loss or a draw is verified and its replay discarded. Results and recordings don't expire, so every past board can still be read. An offending entry can be removed by hand, and its recording goes with it. Where the leaderboard is enabled, this browser keeps the replay of your latest scored run until it is posted, the server refuses it for good, or its board closes. Posting uses no account or email, and personal records don't sync across devices. [Optional accounts](../server/accounts/README.md) aren't linked to the leaderboard.

### Anti-cheat, honestly

The verifier makes a posted score truthful: it is the result of a real game against the real opponents on the real board. It does not prove the game was the player's first. The date and the seed are both public, so a player can practice a board offline, in another browser, or with a forward-set clock before posting, and the streak in the share text is a local number nobody checks. The leaderboard is for bragging rights among friends, not for prizes.

The standings don't help anyone copy a winner on today's board. The server gives out no recording until the board's day is over, so finishing first in a private window doesn't reveal one. One gap is left: yesterday's board takes posts for one more day, while its top games can be watched. Someone who left that board unfinished in a tab, or who posts with a script, could follow a winner's moves there. A full copy only ties the winner and ranks below them, but a copy with a better ending could pass them.

### Why midnight UTC

A shared leaderboard needs everyone on the same board at the same time, so the day changes at 00:00 UTC everywhere. West of UTC that can fall in the evening, and east of it in the morning. **Daily Conquest** and today's standings therefore show the time left, which reads the same in every time zone. If the leaderboard is ever dropped, local midnight would suit players better. That would mean deriving the date from the player's own calendar in `dailyDate()` and bumping `DAILY_VERSION`, so older records aren't read as local boards.

## Supply and campaign reports

The board header shows the round and, in a daily game, the date and practice status. Open the turn order to see every player's land, largest connected group and stock. Each territory in the largest group earns one new die at turn end. Select the group count to highlight those lands. The attack preview compares this count with the projected value after a win. Placement and stockpile caps still apply.

The end-of-match report shows your turns, attacks won, most land held, and your best reinforcement total. Its chart samples your land at the start, after each of your turns, and at the finish. Peaks count every attack, so a brief mid-turn high can exceed the chart's samples. The chart has a text equivalent for screen readers.

**Try again** after an ordinary match restores the original setup, starting board, dice and turn order and goes straight into play. If you used **New map**, it retries the board you accepted. If a bot cannot load and Balanced AI takes its seat, the map preview opens first to say so.

## Testing and extending the calendar

Going first helps on its own. On the 365 boards the previous rules would have picked for 2027, the bots won fewer than 16 of 64 games on 112 days. Moving the human to the front of the same turn orders, keeping the maps and the other seats' relative order, brought that down to 49 days. Screening the boards catches those difficult cases too.

`scripts/daily-boards.mjs` tries seeds in order, starting at the hash of the daily ID, then the hash of that ID with `#1`, `#2` and so on. It skips seeds where seat 0 would go later. Choosing an existing turn order keeps the engine, replays and verifier in agreement. If none of 100 candidates qualifies, generation fails before writing.

`scripts/lib/daily-boards.mjs` rotates Lookahead, Strategist, Adaptive and Balanced through seat 0. Each plays once as written, then 15 more times with its own seeded decision stream and a 25% chance per decision of using Balanced's choice. This varies the player's decisions only. All other seats always run `ai_default` with the engine's own streams. Draws at the interactive 300-turn limit count as non-wins. A pass can be a winning first decision.

The rating bands divide the screened calendar into roughly equal groups. To check the ordering, we played the 3,287 boards from 2031 through 2039 using two strategies that had no part in selecting them. Each board got 16 Basic games and 16 Defensive games with a 15% chance per decision of using Basic's choice. Their combined win rate fell with every step up in difficulty, from 61.5% at 1/5 to 47.4%, 40.6%, 36.0% and 31.2% at 5/5. These figures describe bot play only.

- Run `npm run daily:boards` to recompute all selections and win counts, and check a win for every date with `verifyDailyReplay`. The regular tests check the entire calendar's opening seats and a year of verified wins.
- To extend the calendar, increase `LAST_YEAR` in `scripts/daily-boards.mjs`, run `npm run daily:boards -- --write`, then `npm run daily:boards`. The writer refuses to change existing rows.
- To change boards that haven't opened yet, start the new rule on the first of a later month, delete the rows in `src/game/dailyBoards.js` from that month on, then run the same two commands. A new `DAILY_VERSION` changes every seed, so delete all the rows first. In both cases, update the table's hash in `tests/game/dailyChallenge.test.js` and deploy the Worker before Pages.
- Tuning Lookahead, Strategist or Adaptive changes the survey's win counts, but the published boards stay as they are. Leave the table alone and update `tests/scripts/dailyBoards.test.js` as its header says. `npm run daily:boards` fails from then on. To extend the calendar or change unopened boards later, do it on a branch from the last commit where both commands passed, then cherry-pick the result, including `LAST_YEAR`.
- The browser and Worker read the same `src/game/dailyBoards.js`. Each day stores two digits for the seed attempt and two for the win count. No winning moves ship with the game. There are distinct boards through December 31, 2046. If a build outlives that calendar it cycles through the screened boards under fresh daily IDs, starting with the January 1, 2027 board. Extend before that point to keep old recordings from revealing a future board.

## Implementation contract

- `src/game/dailyChallenge.js` owns UTC dates, the versioned identity (`daily-v1-YYYY-MM-DD`), the seed and the board rating. Version 1 is four seats on Small, the original `ai_default` in all three opponent seats, human seat 0, no handicap. `rating` and `botWins` describe the board. The lineup stays `difficulty: 'hard'`. A pinned checksum guards the initial engine state. If a future engine, map or AI change alters a board that could already have been played, advance `DAILY_VERSION`, which also moves the storage namespace and the ID prefix, and rebuild the calendar as described above. Changes limited to unopened dates can keep the version. Deploy the leaderboard Worker before Pages and before the first changed UTC date.
- `src/store/dailyRecords.js` keeps the scored result, the practice count and the leaderboard post per date under `dicewars_daily_v<version>`, newest 30 dates retained. A real storage failure reports `available: false` and play continues; a corrupt stored value is replaced on the next save.
- `src/store/dailyPending.js` keeps the one unposted run (`{ date, replay }`) under its own key, `dicewars_daily_pending_v<version>`, so a quota failure on a replay cannot cost the record or the streak. The controller writes it when the scored result is recorded, not after a failed post, and only in the tab whose attempt counted. Reading it drops bad data and closed boards.
- Both screens post through `postScoredRun` in the controller and send the replay frozen at scoring (`dailyResult.replay`), never `store.currentReplay`, which spectating replaces: the server recognises a retry by its moves and the name. A rejection listed in `isFinalRejection` (`src/game/dailyLeaderboard.js`) removes the pending run. Any other error keeps it: a rejected name, a rate limit, an outage or a deployment fault. A new server code needs a place in that list if the same replay can never pass.
- `src/game/matchJournal.js` reads resolved state transitions without consuming RNG or changing engine state. The controller records both human and AI actions and freezes the journal at the human's result. Statistics never block the game loop.
- `src/game/dailyShare.js` formats the share text. `src/game/dailyLeaderboard.js` is the HTTP client; it is disabled unless the build sets `VITE_DAILY_LEADERBOARD_URL` (the Pages deploy reads the repository variable `DAILY_LEADERBOARD_URL`). Its `FIRST_BOARD` is the oldest board the standings offer.
- Each win in the standings has a `replayId`, or `null` until its board's day is over or if it has no recording. The Worker enforces the wait, for the standings and the recording alike, because a check in the game could be bypassed. `DailyStandingsDialog` offers only the top three. If it is open when the day ends, it loads the board again to offer them, five seconds late (`useTimeLeft`) in case the server's clock is behind. `fetchDailyReplay` names the seats, since the server keeps only the board and the moves, and `prepareReplay` checks those moves as it does for a shared link.
- `src/game/dailySubmission.js` shares the submission version and name normalization. The Worker revalidates every post and applies moderation on the server.
- `src/game/verifyDailyReplay.js` checks actions in a bounded pass with `recordHistory: false`. It is the pure verifier shared with the server in `server/daily-leaderboard/` (a Cloudflare Worker with D1). See that folder's README for deployment, including the measured CPU cost per verification: long games exceed the free plan's budget, so a paid plan with `[limits] cpu_ms` enabled is a prerequisite for setting `DAILY_LEADERBOARD_URL`.
- Daily identity lives outside the ordinary `store.config`, so the player's own setup survives the daily detour. The controller resolves the daily setup and refuses a reroll; the UI is not the only guard.
- No engine rules, AI strategies, handicap rules, arena/tournament fields, replay schemas, or ML encoding/weights are changed by this feature.
