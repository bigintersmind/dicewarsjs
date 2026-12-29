-- Daily Conquest shared leaderboard — D1 schema.
--
-- Apply with:  npm run migrate        (remote)
--              npm run migrate:local  (wrangler dev's local D1)
--
-- Every statement is IF NOT EXISTS, so re-applying it is safe.

-- One verified attempt: the numbers the re-simulation produced, plus two hashes
-- used for limits, never for identity.
CREATE TABLE IF NOT EXISTS results (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  date        TEXT    NOT NULL,             -- board date, YYYY-MM-DD UTC
  name        TEXT    NOT NULL,             -- normalized display name
  won         INTEGER NOT NULL,             -- 0/1 — only wins are ranked
  drew        INTEGER NOT NULL DEFAULT 0,   -- 0/1 — turn-cap draw
  turns       INTEGER NOT NULL,             -- human turns; the ranking key
  attacks     INTEGER NOT NULL,
  captures    INTEGER NOT NULL,
  ip_hash     TEXT    NOT NULL,             -- salted SHA-256 of the address (IPv6: its /64)
  replay_hash TEXT    NOT NULL,             -- SHA-256 of the replay's IDENTITY (see below)
  created_at  TEXT    NOT NULL              -- ISO 8601; ties break on id
);

-- Serves both the board query (date + won, ordered by turns then created_at)
-- and the rank count, which filters on exactly those columns.
CREATE INDEX IF NOT EXISTS idx_results_board ON results (date, won, turns, created_at);

-- One submitter re-posting the same game to the same board is a duplicate, not
-- a second attempt (usually a retry after a lost response, which the handler
-- answers idempotently: the same name gets the stored row's numbers back with a
-- 200, and only a DIFFERENT name on the same replay is refused). Scoped by
-- ip_hash on purpose: on a fixed seed two different people CAN produce
-- byte-identical replays — a short forced loss especially — and the second of
-- them must not be turned away. Enforced in SQL as well as in the handler so a
-- race can't slip two in.
--
-- replay_hash is over the replay's verified IDENTITY — the date, the board
-- fields and each action's type and territories — not the raw body, so a retry
-- hashes the same however the client ordered its keys, at any level, and whatever
-- wall-clock `metadata` or extra fields it carried.
CREATE UNIQUE INDEX IF NOT EXISTS idx_results_replay ON results (date, ip_hash, replay_hash);

-- The recording of each win, for other players to watch. Written in the SAME batch
-- as its result and rebuilt from what the verifier checked, never the posted body.
-- A table of its own, because SQLite can't add a column only IF NOT EXISTS and this
-- file must stay safe to re-apply. Deleting a result deletes its recording.
CREATE TABLE IF NOT EXISTS replays (
  result_id INTEGER PRIMARY KEY REFERENCES results (id) ON DELETE CASCADE,
  replay    TEXT    NOT NULL                -- JSON { version, config, actions }, 3-10 KB
);

-- Accepted submissions per address per board. Bumped in the SAME batch as the
-- insert, by a conditional upsert (`... DO UPDATE SET count = count + 1 WHERE
-- count < N`), so the cap is enforced by the write itself: concurrent requests
-- cannot all read an under-cap value and then all insert, and a failed bump
-- cannot leave a row behind that nothing was charged for.
--
-- A daily cron deletes the rows of closed boards from this table and from
-- requests_per_ip. It never touches results or replays.
CREATE TABLE IF NOT EXISTS submissions_per_ip (
  date    TEXT    NOT NULL,
  ip_hash TEXT    NOT NULL,
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, ip_hash)
);

-- Submission ATTEMPTS per address per board, charged before the replay is
-- verified. `submissions_per_ip` counts what was accepted, which is exactly the
-- traffic that costs nothing to produce: a body that fails verification is the
-- expensive request, and it used to be free. This is the counter that bounds
-- how much CPU one address can spend, whatever the verdict.
CREATE TABLE IF NOT EXISTS requests_per_ip (
  date    TEXT    NOT NULL,
  ip_hash TEXT    NOT NULL,
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, ip_hash)
);
