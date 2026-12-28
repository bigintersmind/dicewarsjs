# Player accounts (Cloudflare Worker + D1)

Optional sign-in for https://dicewars.cc/. Guests keep playing and posting without one. The Worker wraps [Better Auth](https://better-auth.com/), an open-source sign-in library, and keeps players in its own D1 database, apart from the leaderboard's.

An account holds an email address and a unique player name. **It isn't linked to the daily leaderboard yet**: a guest can still post under a name that an account has reserved.

## API

The game reads the base URL from `VITE_ACCOUNTS_URL` at build time and calls it through `src/game/accounts.js`. The session is an `HttpOnly` cookie, so requests need `credentials: 'include'`.

| Request                     | Body              | Reply                                       |
| --------------------------- | ----------------- | ------------------------------------------- |
| `GET /auth/session`         |                   | `{ user: { name, email } \| null, google }` |
| `POST /auth/code`           | `{ email }`       | `{ ok }` after emailing a six-digit code    |
| `POST /auth/sign-in`        | `{ email, code }` | `{ user }`, creating the account if needed  |
| `POST /auth/google`         | `{}`              | `{ url }` to send the page to               |
| `GET /auth/callback/google` |                   | Redirect to the game with `?account=`       |
| `POST /auth/name`           | `{ name }`        | `{ ok }`                                    |
| `POST /auth/sign-out`       | `{}`              | `{ ok }`                                    |
| `POST /auth/delete`         | `{}`              | `{ ok }`. Needs a sign-in from the last day |

`name` is `null` until the player picks one. `google` says whether that button works. Errors are `{ "error": "<code>", "message": "<player-readable>" }`.

**Only these paths are reachable.** Better Auth has many more endpoints, and most of its security advisories concern ones the game doesn't use. `ROUTES` in `src/index.js` maps each public path to one of them, builds its request from checked fields and picks what goes back. Add to that list rather than exposing Better Auth's own paths.

## What is stored

Email address, player name, sign-in times and, for Google, the account ID. The hooks in `src/auth.js` drop Google's name, photo and tokens, and the address and browser behind each session. Codes are stored hashed. Keep `public/privacy.html` in step with any change here.

Names follow the leaderboard's rules and blocklist. `nameKey` treats "Dice King", "dice_king" and "DICE-KING" as one name.

## Limits

| Limit                           | Cap             |
| ------------------------------- | --------------- |
| Posts and callbacks per address | 20 a minute     |
| Codes per email address         | 8 a UTC day     |
| Codes per network address       | 20 a UTC day    |
| Codes in total                  | 1,000 a UTC day |
| Tries per code                  | 3               |

An IPv6 caller counts as its whole `/64` network (`server/network.js`), because one connection can usually use any address in it.

Someone can use up another person's eight codes for a day. Google sign-in and existing sessions still work for them. A cron trigger at 03:37 UTC deletes expired sessions, codes and counts.

## Set up

Do these in order. The site shows no sign-in until the last step.

1. **Move DNS for dicewars.cc to Cloudflare** and wait until the domain is **Active**. A Worker can use a custom address only there. On `workers.dev`, browsers would treat the sign-in cookie as another site's and not send it.
2. **Turn on email.** In the Cloudflare dashboard, open **Compute > Email Service > Email Sending**, choose **Onboard Domain** and pick `dicewars.cc`. Sending to players needs the Workers Paid plan, which the leaderboard already uses. If the domain has no DMARC record, this adds one that tells receivers to reject mail from dicewars.cc that doesn't pass its checks. If you send mail from that domain elsewhere, set those records up first.
3. **Create the database.** From the repository root, run `npm ci`, which installs Better Auth. Then, from `server/accounts/`:

   ```sh
   npm install
   npx wrangler login
   npx wrangler d1 create dicewars-accounts
   ```

   Copy the printed id into `database_id` in `wrangler.toml` and commit it. It isn't a secret.

4. **Apply the schema, set the secret and deploy.** `wrangler deploy` also creates the `api.dicewars.cc` address.

   ```sh
   npm run migrate
   openssl rand -hex 32              # enter this value at the secret prompt
   npx wrangler secret put BETTER_AUTH_SECRET
   npm run deploy
   ```

   Check that https://api.dicewars.cc/auth/session answers `{"user":null,"google":false}`.

5. **Optional: Google.** In the [Google Cloud console](https://console.cloud.google.com/auth/clients), create a web OAuth client with the redirect URI `https://api.dicewars.cc/auth/callback/google`. On the consent screen, set the home page to `https://dicewars.cc/` and the privacy policy to `https://dicewars.cc/privacy.html`, and publish the app. Then set both values:

   ```sh
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```

6. **Turn it on.** In `.github/workflows/deploy.yml`, make sure the build step's `env:` has this line:

   ```yaml
   VITE_ACCOUNTS_URL: ${{ vars.ACCOUNTS_URL }}
   ```

   Then set the variable. The next Pages deploy shows the sign-in button. Deleting the variable hides it again.

   ```sh
   gh variable set ACCOUNTS_URL --body "https://api.dicewars.cc"
   ```

The leaderboard can later join this address with a route for `api.dicewars.cc/daily/*`, which runs ahead of a custom domain.

## Keep Better Auth up to date

Better Auth is a pinned dev dependency in the root `package.json`, so the tests and the Worker use the same copy. The game's own bundle doesn't include it. Watch its [security advisories](https://github.com/better-auth/better-auth/security/advisories). To update:

```sh
npm install --save-dev --save-exact better-auth@latest   # from the repository root
npx vitest run tests/server/accountsWorker.test.js
npm --prefix server/accounts run deploy
```

A test fails when a new version needs a table or column that `schema.sql` lacks. Adding a column to a live table takes an `ALTER TABLE`, because the schema's statements are all `IF NOT EXISTS`.

## Local development

Put these in a git-ignored `server/accounts/.dev.vars`:

```sh
BETTER_AUTH_SECRET="any-long-random-string-for-local-use"
BASE_URL="http://localhost:8788"
ALLOWED_ORIGINS="http://localhost:3000"
```

Run `npm run migrate:local` and `npm run dev` here, then `VITE_ACCOUNTS_URL=http://localhost:8788 npm run dev` from the repository root. Wrangler doesn't send email locally. It logs the path of a text file holding each message, code included.

Export only functions and the default handlers from `src/index.js`. The Workers runtime won't start a Worker whose entry module exports a plain constant.

## Tests

From the repository root, run

```sh
npx vitest run tests/server/accountsWorker.test.js tests/game/accounts.test.js tests/ui/AccountDialog.test.js
```

The server tests run the real Better Auth against in-memory SQLite, with Google and email stubbed.
