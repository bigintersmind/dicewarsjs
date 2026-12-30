# Daily Conquest leaderboard (Cloudflare Worker + D1)

The Worker reconstructs the UTC board, checks each human move and reproduces the
seeded opponents with `ai_default`. It computes the score from the verified
journal. A loss freezes at elimination, even if the player watches the bots
finish. Every move in that continuation still has to match.

## API

The game reads the Worker's base URL from `VITE_DAILY_LEADERBOARD_URL` at build time.

### `GET /daily/{YYYY-MM-DD}`

```json
{
  "date": "2026-09-16",
  "entries": [
    { "rank": 1, "name": "Ivan", "turns": 14, "at": "2026-09-16T09:41:02.113Z", "replayId": 412 }
  ],
  "totals": { "finished": 37, "won": 12 }
}
```

Top 50 **wins**, fewest human turns first, earliest submission breaking a tie.
Losses and draws count toward `totals.finished`. Closed boards remain readable.
`replayId` is `null` until the board's UTC day is over, and for a win posted
before the Worker kept recordings.

### `GET /daily/{YYYY-MM-DD}/replays/{replayId}`

The recording of a win on that board. The example abbreviates its config and actions.

```json
{ "version": 2, "config": {}, "actions": [] }
```

It holds only the verified board and moves. The caller names the players from the
standings. Everyone gets the same dice, so a recording gives its board away. The Worker
answers `404` until the board's UTC day is over, whoever asks.

### `POST /daily/{YYYY-MM-DD}/results`

Send the full game recording. The example abbreviates its config and actions.

```json
{ "version": 1, "name": "Ivan", "replay": { "version": 2, "config": {}, "actions": [] } }
```

A new result returns `201`.

```json
{ "accepted": true, "won": true, "turns": 14, "rank": 1, "totals": { "finished": 38, "won": 13 } }
```

`rank` is `null` for a loss or a draw.

Retrying the same board and replay from the same address with the same
normalized name returns `200` and the current rank without another insert.
A different name on that retry gets `400 duplicate`.

### Errors

All errors are `{ "error": "<code>", "message": "<player-readable>" }`.

| Status | Code                 | Meaning                                                                |
| ------ | -------------------- | ---------------------------------------------------------------------- |
| 400    | `invalid_body`       | Malformed date, bad JSON, JSON nested >32 deep, wrong `version`        |
| 400    | `name_rejected`      | Name fails the length, character or fake-dot rules                     |
| 400    | `name_blocked`       | Name is well formed but reserved or on the blocklist                   |
| 400    | `name_url`           | Name spells out a web address, such as "evil com" or "www evil"        |
| 400    | `wrong_board`        | Replay is not this date's board (seed, size, or a handicap)            |
| 400    | `unverifiable`       | Illegal human move, edited opponent turn, or a torn replay             |
| 400    | `not_finished`       | The game was abandoned rather than finished                            |
| 400    | `duplicate`          | Someone at this address already posted this replay under another name  |
| 400    | `date_closed`        | Not today's or yesterday's board (UTC)                                 |
| 403    | `forbidden`          | POST without a listed `Origin` header                                  |
| 415    | `invalid_body`       | POST whose `Content-Type` is not `application/json`                    |
| 400    | `invalid_body`       | Body over 64 KB, or with no `Content-Length` at all (bytes, not chars) |
| 429    | `rate_limited`       | Over 20 posts a minute, 12 attempts or 3 accepted results per address  |
| 404    | `not_found`          | No such endpoint                                                       |
| 404    | `replay_not_found`   | No such recording on that board, or the board's day isn't over         |
| 405    | `method_not_allowed` | Wrong verb for the route                                               |
| 503    | `unavailable`        | Database error, or `IP_SALT` is not configured                         |

The browser uses `LEADERBOARD_MESSAGES` in `src/game/dailyLeaderboard.js`.
Unknown codes fall back to a single line of server copy up to 200 characters,
or a generic rate-limit or server error for `429` and `5xx`. `rate_limited` has
one line of browser copy, so it must fit both the minute limit and the daily caps.

### Validation and browser access

The browser and Worker both use `src/game/dailySubmission.js` for the envelope
version and name rules. The Worker validates submissions again. It normalizes
names to NFC, collapses whitespace and requires 1–16 letters, digits, spaces,
underscores or hyphens with a visible letter or digit. That rules out the dots,
colons and slashes in a web address. Some scripts have letters or digits drawn
as a dot. The known ones are refused between two cased letters, or between a
cased letter and a plain digit, as in `evilꓸcom`. Words in their own scripts keep
them, and so do Korean dates such as `3ㆍ1`. A name longer than 256 characters is
refused before any of this, because long runs of mixed accents are slow to
normalize.

The server alone checks reserved names, blocked terms and addresses spelled out
without a dot (`evil com`, `www evil`, `evildotgg`) in `src/names.js`.

Neither check catches everything. `evilcom` passes because `telecom` has to, and
`evil net` because `sky_net` has to. An address written wholly in Lisu letters,
which look like Latin capitals, passes too.

`GET` is public. Only listed origins receive `Access-Control-Allow-Origin`.
`OPTIONS` returns `204` with preflight headers. Since simple cross-origin
requests can reach a handler even when the page cannot read the response,
`POST` requires a listed `Origin` and `application/json` before reading the body.
Non-browser callers can supply their own origin. Size, depth, verification
and rate limits apply to every caller.

### Rate limits

| Limit                | Cap         | Counted                       | Bounds            |
| -------------------- | ----------- | ----------------------------- | ----------------- |
| `LIMITER` binding    | 20 a minute | before the body is read       | malformed floods  |
| `requests_per_ip`    | 12 a board  | before the replay is verified | CPU spend         |
| `submissions_per_ip` | 3 a board   | with the insert, in one batch | rows on the board |

All three are per address. Throughout this file, the address of an IPv6 caller means its
whole `/64` network, because one connection can usually use any address in it
(`server/network.js`). People who share an address share its allowance. Someone with
several networks gets one for each.

The first is a Workers
[rate limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/),
set in `wrangler.toml`. It counts every `POST` from a listed origin, valid or not.
Cloudflare counts separately in each of its locations and only approximately, so
it stops floods but isn't an exact quota. If the limiter fails, the Worker logs
the error and accepts the post, because the caps in D1 still apply. `GET` has no limit.

The other two are D1 counters, enforced by conditional SQL writes. Malformed
submissions and disallowed origins or names cost no attempt. Failed verification
and retries count as attempts. D1 commits a result and its submission count in
one batch.

### Retention

A cron trigger runs daily at 03:17 UTC and deletes old rows from
`requests_per_ip` and `submissions_per_ip`. It keeps today, yesterday and one
spare day. If a delete fails, the run shows as failed and the next one catches
up. It never deletes from `results` or `replays`, because the standings in the
game go back to the first board.

## Stored data and limitations

Each row stores date, time, display name, verified win and draw flags, turns,
attacks, captures and two SHA-256 digests. The address digest includes a secret
salt and board date (`${IP_SALT}:${date}:${address}`). The replay digest covers
the date, board fields in a stable order and actions, excluding metadata such
as timestamps. The database doesn't store the raw address. The Worker passes it
to Cloudflare's rate limiter as a key.

`replays` holds the recording of each win, inserted in the same batch as its result.
The Worker rebuilds it from the verified fields, so nothing else in a post can reach
another player. The replay of a loss or a draw is discarded.

The browser uses `localStorage` to score the first completed attempt. A player
can still practice offline and submit a better run. The blocklist also requires
manual oversight. To remove an offending entry, substitute its row id. Its
recording goes with it.

```sh
npx wrangler d1 execute dicewars-daily --remote \
  --command "DELETE FROM results WHERE id = 123"
```

## Deploy

Run the following commands from `server/daily-leaderboard/`. This directory has
its own `package.json` for Wrangler.

```sh
npm install
npx wrangler login
npx wrangler d1 create dicewars-daily
```

The committed `database_id` in `wrangler.toml` belongs to the live site. On another
account, replace it with the returned id and set `FIRST_BOARD` in
`src/game/dailyLeaderboard.js` to the day your leaderboard opens. Don't move
`FIRST_RATED_BOARD` in `src/game/dailyChallenge.js`, because the calendar's rows
count from it. Check that `ALLOWED_ORIGINS` includes the deployed game’s origin,
`https://dicewars.cc`. Apply the schema (safe to rerun), set a long random secret
and deploy.

```sh
npm run migrate
openssl rand -hex 32              # enter this value at the secret prompt
npx wrangler secret put IP_SALT
npm run deploy
```

The deploy also creates the cron trigger and the rate limiter, so there is
nothing to set up in the dashboard. The limiter's `namespace_id` must be unique
in the Cloudflare account. `dicewars-game-stats` uses `28501`, this Worker
`28502` and `dicewars-accounts` `28503`.

Check that the printed URL answers `/daily/<today>` (UTC) with an empty board. The next
day, open the Worker's **Cron Events** in the dashboard and check that the 03:17
run succeeded. A new trigger can take 15 minutes to start and its first event
another 30 to appear.

To turn the leaderboard on, set the GitHub repository variable to the printed
Worker URL without a trailing slash. The Pages build passes this to Vite. Leaving the variable unset keeps daily results local.

```sh
gh variable set DAILY_LEADERBOARD_URL --body "https://dicewars-daily-leaderboard.<subdomain>.workers.dev"
```

### Deploy order

If `schema.sql` has changed, run `npm run migrate` before `npm run deploy`. The Worker
already running ignores a new table. The new Worker answers `503` for the standings and
for every win posted until its table exists.

Wrangler bundles the game modules by relative import. Deploy the Worker
before or alongside Pages when changing shared rules, scores or submissions.
An older verifier may reject legitimate games. The shared dependencies include

- `src/engine/` and `src/utils/config.js`
- `src/ai/ai_default.js`, `src/ai/randomAttack.js` and `src/ai/playerCount.js`
- `src/game/dailyChallenge.js`, `src/game/dailyBoards.js`, `src/game/dailySubmission.js`, `src/game/matchJournal.js` and `src/game/verifyDailyReplay.js`
- `src/arena/replayFormat.js`

`server/accounts/` bundles the name rules (`src/game/dailySubmission.js` and
`src/names.js`), so deploy that Worker too when they change.

Bump `DAILY_VERSION` when a change alters a board that may already have been
played, so different recipes receive distinct identifiers. A change that affects
only dates that haven't opened yet can keep the version. Deploy the Worker
before the first of those dates. A bump also needs a new calendar. See
[Testing and extending the calendar](../../docs/DAILY_CONQUEST.md#testing-and-extending-the-calendar).

Both builds need the same calendar. After a change to `dailyBoards.js`, deploy
the Worker first, then Pages before the first changed date opens. The Worker
reads the pretested seed and never runs the survey on a request. From the
repository root, `npm run daily:boards` checks a winning recording for every
scheduled board against this verifier.

### Local development

```sh
npm run dev              # wrangler dev on http://localhost:8787
npm run migrate:local    # apply the schema to the local D1
```

To run the cron handler locally, open
`http://localhost:8787/cdn-cgi/local/scheduled` while `npm run dev` is running.

Export only functions and the default handlers from `src/index.js`. The Workers
runtime won't start a Worker whose entry module exports a plain constant.

Without `CF-Connecting-IP`, local requests share the `unknown` rate limit bucket.
To test per-address limits locally, put these values in a git-ignored
`.dev.vars` file. **Leave `TRUST_FORWARDED_FOR` unset in production.** A caller
can choose any `X-Forwarded-For` header. Recent versions of `wrangler dev` set
`CF-Connecting-IP` themselves, which takes precedence. Send your own to pose as another
address.

```sh
IP_SALT="local-dev-salt"
TRUST_FORWARDED_FOR="1"
```

### Cost and limits

The Worker needs the Workers Paid plan, because `wrangler.toml` sets `cpu_ms` to 200.
Long spectated games can exceed the free plan's 10 ms CPU budget. Historical
M-series Mac measurements were 1.6 ms median for a typical game and 6.5 ms
median / 10.4 ms p90 for 840 actions over 215 turns. Check deployed CPU usage
when changing the verifier.

A recording is 3–10 KB. A hundred wins a day would add about 200 MB a year, and D1
allows 10 GB per database.

## Tests

From the repository root, run

```sh
npx vitest run tests/server tests/game/dailyLeaderboard.test.js
```

The server tests play real games with `GameController` and exercise production
SQL against in-memory SQLite. The D1 stand-in serializes batches on one
connection. These tests check SQL predicates and rollback. They cannot
reproduce live D1 concurrency or measure deployed CPU time.
