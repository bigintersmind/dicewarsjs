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
| `POST /auth/name`           | `{ name, email }` | `{ name }`, as saved                        |
| `POST /auth/sign-out`       | `{}`              | `{ ok }`                                    |
| `POST /auth/delete`         | `{ email }`       | `{ ok }`. Needs a sign-in from the last day |

`name` is `null` until the player picks one. `google` says whether that button works. Errors are `{ "error": "<code>", "message": "<player-readable>" }`, except on the callback. A whole page is waiting there, so every failure goes back to the game as `?account=failed`.

The `email` sent with a name or a deletion is the address that the dialog shows. If another tab has signed in to another account since, the Worker answers `other_account` and changes nothing.

**Only these paths are reachable.** Better Auth has many more endpoints, and most of its security advisories concern ones the game doesn't use. `ROUTES` in `src/index.js` maps each public path to one of them, builds its request from checked fields and picks what goes back. Add to that list rather than exposing Better Auth's own paths.

## What is stored

Email address, player name, the times of sign-up, sign-in and the last visit and, for Google, the account ID. The hooks in `src/auth.js` drop Google's name, photo and tokens, and the address and browser behind each session. An address that Google reports as unverified gets no account. Codes are stored as keyed hashes, beside the email address they were sent to, until they are used or the daily cleanup.

Cloudflare's email service logs the recipient's address and the subject line for 31 days. The sign-in code appears only in the message body. After delivery failures or spam complaints, Cloudflare may keep an address on its do-not-send list indefinitely.

The Worker's error lines stay in the dashboard for a week. `wrangler.toml` leaves out the log of each request, because it holds the caller's IP address.

The browser remembers the player name in `localStorage`. `sessionStorage` holds the email address that a code went to, so closing the dialog or reloading the page doesn't lose that step. It is ignored once the code has expired.

Keep `public/privacy.html` in step with any change here.

Names follow the leaderboard's rules and blocklist, so deploy this Worker too after changing `src/game/dailySubmission.js` or `server/daily-leaderboard/src/names.js`. `nameKey` treats "Dice King", "dice_king" and "DICE-KING" as one name.

## How long a sign-in lasts

90 days from the player's last visit. The home screen asks for the session of a player who has signed in, and the server then renews the cookie, at most once a day.

**In Safari and other iPhone browsers it lasts seven days.** Their engine, WebKit, shortens a cookie when the server that sets it is on another network than the page. The site is on GitHub's network and this Worker on Cloudflare's. A player who comes back within six days stays signed in.

## Limits

| Limit                           | Cap             |
| ------------------------------- | --------------- |
| Posts and callbacks per address | 20 a minute     |
| Codes per email address         | 8 a UTC day     |
| Codes per network address       | 20 a UTC day    |
| Codes in total                  | 1,000 a UTC day |
| Tries per code                  | 3               |

An IPv6 caller counts as its whole `/64` network (`server/network.js`), because one connection can usually use any address in it. An email address counts without its `+tag`.

Cloudflare has a daily sending quota of its own. It starts low for a new account and grows with use. Past it, players are told that the code couldn't be sent.

Someone can use up another person's eight codes for a day. Google sign-in and existing sessions still work for them. A cron trigger at 03:37 UTC deletes expired sessions, codes and counts.

## Set up

Do these in order. The site shows no sign-in until the last step.

1. **Move DNS for dicewars.cc to Cloudflare.** A Worker can use a custom address only there. On `workers.dev`, browsers would treat the sign-in cookie as another site's and not send it.

   The domain is registered with Squarespace and has DNSSEC on. **Turn DNSSEC off well before you change the nameservers.** Otherwise the site is offline for many visitors until their resolvers forget the old DNSSEC record, which takes up to a day.

   1. In the Cloudflare dashboard, add `dicewars.cc` and compare the records it imports with the ones in Squarespace. Add any it missed, such as the TXT records `_dmarc` and `_github-pages-challenge-bigintersmind`. Set them all to **DNS only**, so that GitHub can keep renewing the site's certificate. Leave the nameservers alone for now.
   2. In Squarespace, open the domain and turn off **DNS > DNSSEC**. Wait 36 hours, then check that `dig +short DS dicewars.cc` prints nothing.
   3. In Squarespace, open **DNS > Domain Nameservers**, choose **Use Custom Nameservers** and enter the two from Cloudflare. Wait until Cloudflare shows the domain as **Active**.
   4. Wait two more days, because some resolvers keep using the old nameservers until then. DNSSEC would take the site offline for their visitors. Then turn it on in Cloudflare, and copy the DS record to **DNS > DNSSEC > Add record** in Squarespace.
   5. Correct the hosting line in `CLAUDE.md`, which says that DNS is at Squarespace.

2. **Install, turn on email and create the database.** From the repository root, run `npm ci`, which installs Better Auth. Then, from `server/accounts/`:

   ```sh
   npm install
   npx wrangler login
   npx wrangler email sending enable dicewars.cc
   npx wrangler d1 create dicewars-accounts
   ```

   Copy the printed id into `database_id` in `wrangler.toml` and commit it. It isn't a secret.

   In the Cloudflare dashboard, open **Compute > Email Service > Email Sending**, select the domain and turn off **Settings > Enable email preview**. Otherwise Cloudflare keeps a copy of every email for a week, which the privacy page doesn't mention.

   Sending to players needs the Workers Paid plan, which the leaderboard already uses. The domain's DMARC and SPF records tell receivers to reject any other mail from dicewars.cc. The sign-in emails pass, because Cloudflare signs them as dicewars.cc. Change those records before sending mail from the domain in any other way.

3. **Apply the schema, set the secret and deploy.** `wrangler deploy` also creates the `api.dicewars.cc` address. Changing the secret later signs everyone out.

   ```sh
   npm run migrate
   openssl rand -hex 32              # enter this value at the secret prompt
   npx wrangler secret put BETTER_AUTH_SECRET
   npm run deploy
   ```

   Check that https://api.dicewars.cc/auth/session answers `{"user":null,"google":false}`. Then ask for a code with your own address, which also tests the database and the email:

   ```sh
   curl https://api.dicewars.cc/auth/code -H 'Origin: https://dicewars.cc' --json '{"email":"you@example.com"}'
   ```

   It should answer `{"ok":true}`, and the code should arrive. If not, the Worker's log says why (`npm run tail`, or the dashboard).

4. **Optional: Google.** In the [Google Cloud console](https://console.cloud.google.com/auth/clients), create a web OAuth client with the redirect URI `https://api.dicewars.cc/auth/callback/google`. On the consent screen, set the home page to `https://dicewars.cc/` and the privacy policy to `https://dicewars.cc/privacy.html`, and publish the app. Google's sign-in page shows only the domain until you also press **Verify Branding**, which needs the domain verified in Google Search Console and a link to the privacy page on the home screen. Then set both values:

   ```sh
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```

5. **Turn it on.** Set the repository variable and deploy the site. To hide the sign-in button again, delete the variable and deploy once more.

   ```sh
   gh variable set ACCOUNTS_URL --body "https://api.dicewars.cc"
   gh workflow run deploy.yml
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
