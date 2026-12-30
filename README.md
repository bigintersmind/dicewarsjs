# DiceWarsJS

[**Play online**](https://dicewars.cc/) · [Game rules](docs/GAME_RULES.md) · [Tabletop walkthrough and screenshots](https://github.com/bigintersmind/dicewarsjs/blob/5e5a70d8ff0fcb2234454b55b37c9b1025729488/docs/playtest/tabletop.md)

Conquer the map one roll at a time. Choose 2–8 players, a map size and a difficulty, then **Preview map** to see your seat, territories and turn order. Choose **New map** to reroll, **Play** to start, or **AI vs AI** from setup to watch the bots.

## Your turn

1. Select a stack with at least two dice, then a neighboring enemy. The preview shows your odds and how a win would change the number of new dice you earn at turn end.
2. With a mouse, point at the enemy to see the preview and click once to attack. With touch or a keyboard, select it to open the preview, then choose **Roll dice** or select it again. The higher sum wins. Ties go to the defender. If you win, all but one of your dice move into the captured territory. If you lose, one die remains at home.
3. Keep attacking or **End turn**. Your largest connected group earns one new die per territory, placed at random. Select **Largest group** to see which lands count. The last player standing wins.

Use **Tab** to visit your stacks and legal targets, the **arrow keys** to move to a neighbor, **Enter** or **Space** to select, and **E** to end your turn. On macOS, try **Option-Tab** if Tab skips buttons. **Escape**, **Clear** or a click on water closes the group view first, then cancels the selection.

On a phone, pinch to zoom and drag to pan. Settings lets you change the dice style, board hints, connections and whether one press attacks or opens the preview first. Choose the in-game logo to quit.

## Other ways to play

- **Custom** lets you choose each opponent, repeat one, or give yourself extra dice. Lucky and Very lucky drop the lowest one or two rolls on both attack and defense. Presets and competitive games always use fair dice.
- [**Daily Conquest**](docs/DAILY_CONQUEST.md) gives everyone the same board and opponents at midnight UTC. Check the difficulty out of five before playing. From January 1, 2027, you go first on a board that bots have beaten from multiple openings. Your first finish counts toward your streak. Share it, post it to the leaderboard where enabled, or practice again. The next day, watch how the top three won.
- **Arena** runs the bots against each other, in a free-for-all ranked by Elo or a head-to-head elimination bracket. Watch the last match there, or notable ones on the published **Bot leaderboard**.
- **History** lets you step through a finished game, watch at up to 8× speed or copy a replay link. Restart an ordinary game to try the same opening again.

## Run locally

Use Node.js 22.13 or a newer 22.x release. In a worktree, check for a [shared dependency link](CLAUDE.md#conventions-and-gotchas) before installing. Open `http://localhost:3000` after starting Vite.

```bash
npm ci
npm run dev
```

## Write a bot

A bot receives the current board and returns `{ from, to }` to attack or `null` to end its turn. Start with an [example](bots/) or generate one.

```bash
npm run new-bot -- my
npm run validate-bot -- bots/my-bot.js
npm run benchmark-bot -- bots/my-bot.js
npm run arena -- --bots Default,Adaptive --games 50
```

The [Bot Guide](docs/BOT_GUIDE.md) covers the SDK. For built-in opponents, see the [AI developer guide](docs/ai/DEVELOPER_GUIDE.md) and [self-play training notes](docs/ml-bot/).

## Contributing

See [setup and conventions](CONTRIBUTING.md), [architecture](docs/ARCHITECTURE.md) and [testing](docs/TESTING.md).

## Privacy

The live site counts visits with [Cloudflare Web Analytics](https://www.cloudflare.com/web-analytics/), which sets no cookies. It also keeps [daily totals](server/game-stats/README.md) of games started, finished and quit in each mode, with nothing about who played. Local builds and forks count nothing. [Optional accounts](server/accounts/README.md) store an email address and a player name; builds without `VITE_ACCOUNTS_URL` have none. The site's [privacy page](public/privacy.html) covers all of this for players.

## License

[MIT](LICENSE)

The board uses [Lilita One](public/licenses/lilita-one-OFL.txt) and [Nunito Sans](public/licenses/nunito-sans-OFL.txt) under the SIL Open Font License 1.1. The sounds are edited from [Kenney](https://kenney.nl)'s CC0 packs ([sources](public/licenses/kenney-sounds-CC0.txt)). The build includes all three notices in `licenses/`.

## Acknowledgments

- Original game by [GAMEDESIGN](https://www.gamedesign.jp/games/dicewars/)
- Initial JavaScript implementation by [Chris Raff](https://github.com/chrisraff/dicewarsjs)
