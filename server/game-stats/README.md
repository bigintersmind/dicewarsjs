# Game counts (Cloudflare Worker + D1)

Counts how many games people start, finish and quit on https://dicewars.cc/. Page visits are counted separately, by Cloudflare Web Analytics.

## Read the counts

From the repository root, after installing and signing in once (see [Deploy](#deploy)), run

```sh
npm run stats
```

It prints all-time totals by mode, then the last 30 days. The Cloudflare dashboard shows the same tables: open **D1**, choose `dicewars-stats` and query the `by_mode` or `by_day` view.

- **started**: a person left the map preview and began playing.
- **finished**: they won, were eliminated or reached the turn limit. Watching the bots play on afterwards adds nothing.
- **won_percent**: wins out of finished games, so quitting early doesn't lower it.
- **quit**: they left through the in-game menu. Closing the tab sends nothing, so `started` is usually higher than `finished + quit`.
- **watched**: AI vs AI games, which never count as started.

Days are UTC. Ad blockers can stop the reports, so read the numbers as a minimum. They count games, not people.

## What is stored

One row per day, event and mode, holding a total. There are no cookies, identifiers, addresses or game details. The Worker uses the caller's address as a rate limit key and never stores it.

The game sends `POST /{event}/{mode}` and ignores the answer. The Worker accepts only the names in `src/game/gameStats.js`, from the live site's origin, up to 30 a minute per address (per `/64` network on IPv6). A script can fake the origin, so the counts are a guide and not proof.

## Deploy

Run these from `server/game-stats/`.

```sh
npm install
npx wrangler login
npx wrangler d1 create dicewars-stats
```

Copy the returned id into `database_id` in `wrangler.toml`, then apply the schema (safe to rerun) and deploy.

```sh
npm run migrate
npm run deploy
```

Set the printed URL as a repository variable. The next Pages deploy starts reporting. Without the variable, the game reports nothing.

```sh
gh variable set GAME_STATS_URL --body "https://dicewars-game-stats.<subdomain>.workers.dev"
```

## Local development

`npm run migrate:local` and `npm run dev` start the Worker on http://localhost:8787, accepting reports from `npm run preview`. Build the game with `VITE_GAME_STATS_URL=http://localhost:8787 npm run build` and read the counts with `npm run stats:local`.

## Tests

From the repository root, run

```sh
npx vitest run tests/server/gameStatsWorker.test.js tests/game/gameStats.test.js
```
