// Codes sent per UTC day. The total bounds what a script can cost and how much mail it can
// send from dicewars.cc.
export const MAX_CODES_PER_EMAIL = 8;
export const MAX_CODES_PER_ADDRESS = 20;
export const MAX_CODES_TOTAL = 1000;

// The condition is part of the write, so concurrent requests can't all pass an old count.
const COUNT_CODE = `
  INSERT INTO code_counts (day, key, count) VALUES (?, ?, 1)
  ON CONFLICT (day, key) DO UPDATE SET count = count + 1 WHERE count < ?`;

/** Count one code against each limit in turn. Returns false at the first one that is used up. */
export async function chargeCode(db, day, { emailHash, addressHash }) {
  const limits = [
    [`address:${addressHash}`, MAX_CODES_PER_ADDRESS],
    [`email:${emailHash}`, MAX_CODES_PER_EMAIL],
    ['total', MAX_CODES_TOTAL],
  ];
  for (const [key, limit] of limits) {
    const { meta } = await db.prepare(COUNT_CODE).bind(day, key, limit).run();
    if (!meta.changes) {
      if (key === 'total') console.error(`[accounts] all ${limit} codes for ${day} are used up`);
      return false;
    }
  }
  return true;
}

export async function isNameTaken(db, key, userId) {
  const row = await db
    .prepare('SELECT 1 AS taken FROM user WHERE nameKey = ? AND id <> ?')
    .bind(key, userId)
    .first();
  return Boolean(row);
}

/** One statement, so it can't stop halfway: the cascades take the sessions and Google links too. */
export async function deleteUser(db, userId) {
  await db.prepare('DELETE FROM user WHERE id = ?').bind(userId).run();
}

export async function pruneExpired(db, now, day) {
  await db.batch([
    db.prepare('DELETE FROM session WHERE expiresAt < ?').bind(now),
    db.prepare('DELETE FROM verification WHERE expiresAt < ?').bind(now),
    db.prepare('DELETE FROM code_counts WHERE day < ?').bind(day),
  ]);
}
