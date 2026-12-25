// This SQLite stand-in exercises production SQL and atomic batches on one
// connection. It cannot reproduce D1's error wrapping or concurrent transactions.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

function asD1(sqlite) {
  // Serialize batches to prevent overlapping BEGIN statements on one connection.
  let batches = Promise.resolve();

  const runners = (statement, params) => ({
    /** D1 returns the first row, or null — node:sqlite returns undefined. */
    first: async () => statement.get(...params) ?? null,
    all: async () => ({ results: statement.all(...params), success: true }),
    run: async () => {
      const info = statement.run(...params);
      return {
        success: true,
        meta: {
          last_row_id: Number(info.lastInsertRowid),
          changes: Number(info.changes),
        },
      };
    },
  });

  return {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind: (...params) => runners(statement, params),
        ...runners(statement, []),
      };
    },
    batch(statements) {
      const run = batches.then(async () => {
        sqlite.exec('BEGIN');
        try {
          const results = [];
          for (const statement of statements) results.push(await statement.run());
          sqlite.exec('COMMIT');
          return results;
        } catch (err) {
          sqlite.exec('ROLLBACK');
          throw err;
        }
      });
      batches = run.catch(() => {});
      return run;
    },
  };
}

/** @param {string} [worker] - The folder under server/ whose schema to apply. */
export function createTestDatabase(worker = 'daily-leaderboard') {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL(`../../server/${worker}/schema.sql`, import.meta.url), 'utf8'));
  return { DB: asD1(sqlite), sqlite, close: () => sqlite.close() };
}
