// This SQLite stand-in exercises production SQL and atomic batches on one
// connection. It cannot reproduce D1's error wrapping or concurrent transactions.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

function asD1(sqlite) {
  // Serialize batches to prevent overlapping BEGIN statements on one connection.
  let batches = Promise.resolve();
  const counters = sqlite.prepare(
    'SELECT total_changes() AS total, changes() AS changes, last_insert_rowid() AS id'
  );

  // D1's run and all are the same call: rows and write counts together, for any statement.
  function execute(statement, params) {
    const before = counters.get().total;
    const results = statement.all(...params);
    const { total, changes, id } = counters.get();
    return {
      results,
      success: true,
      meta: { last_row_id: Number(id), changes: total === before ? 0 : Number(changes) },
    };
  }

  const runners = (statement, params) => ({
    /** D1 returns the first row, or null — node:sqlite returns undefined. */
    first: async () => statement.get(...params) ?? null,
    all: async () => execute(statement, params),
    run: async () => execute(statement, params),
  });

  return {
    exec: async sql => sqlite.exec(sql),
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
