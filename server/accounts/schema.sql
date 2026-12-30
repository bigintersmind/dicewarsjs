-- Optional player accounts — D1 schema.
--
-- Apply with:  npm run migrate        (remote)
--              npm run migrate:local  (wrangler dev's local D1)
--
-- Every statement is IF NOT EXISTS, so re-applying it is safe. The first four tables belong
-- to Better Auth, which names their columns. tests/server/accountsWorker.test.js fails when an
-- upgrade of Better Auth needs a column that is missing here.

CREATE TABLE IF NOT EXISTS user (
  id            TEXT    NOT NULL PRIMARY KEY,
  name          TEXT    NOT NULL,         -- display name, '' until the player picks one
  email         TEXT    NOT NULL UNIQUE,
  emailVerified INTEGER NOT NULL,
  image         TEXT,                     -- always NULL
  createdAt     DATE    NOT NULL,
  updatedAt     DATE    NOT NULL,
  nameKey       TEXT                      -- the name folded by nameKey() in src/names.js
);
CREATE UNIQUE INDEX IF NOT EXISTS user_nameKey_uidx ON user (nameKey);

CREATE TABLE IF NOT EXISTS session (
  id        TEXT NOT NULL PRIMARY KEY,
  expiresAt DATE NOT NULL,
  token     TEXT NOT NULL UNIQUE,
  createdAt DATE NOT NULL,
  updatedAt DATE NOT NULL,
  ipAddress TEXT,                         -- always NULL
  userAgent TEXT,                         -- always NULL
  userId    TEXT NOT NULL REFERENCES user (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS session_userId_idx ON session (userId);

-- One row per way of signing in with a provider. The tokens are never stored.
CREATE TABLE IF NOT EXISTS account (
  id                    TEXT NOT NULL PRIMARY KEY,
  accountId             TEXT NOT NULL,
  providerId            TEXT NOT NULL,
  userId                TEXT NOT NULL REFERENCES user (id) ON DELETE CASCADE,
  accessToken           TEXT,
  refreshToken          TEXT,
  idToken               TEXT,
  accessTokenExpiresAt  DATE,
  refreshTokenExpiresAt DATE,
  scope                 TEXT,
  password              TEXT,
  createdAt             DATE NOT NULL,
  updatedAt             DATE NOT NULL
);
CREATE INDEX IF NOT EXISTS account_userId_idx ON account (userId);
-- Better Auth refuses a Google account that it finds twice, and two devices signing in at the same
-- moment could store it twice.
CREATE UNIQUE INDEX IF NOT EXISTS account_provider_uidx ON account (providerId, accountId);

-- Hashed email codes and the state of a Google sign-in in progress.
CREATE TABLE IF NOT EXISTS verification (
  id         TEXT NOT NULL PRIMARY KEY,
  identifier TEXT NOT NULL,
  value      TEXT NOT NULL,
  expiresAt  DATE NOT NULL,
  createdAt  DATE NOT NULL,
  updatedAt  DATE NOT NULL
);
CREATE INDEX IF NOT EXISTS verification_identifier_idx ON verification (identifier);

-- Codes sent per day: by email address, by network address (both as keyed hashes) and in total.
CREATE TABLE IF NOT EXISTS code_counts (
  day   TEXT    NOT NULL,
  key   TEXT    NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, key)
);
