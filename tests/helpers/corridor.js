/**
 * Territories in a line. Seat `attacker` holds the first with a stack no roll can stop,
 * so each attack on the next one is a sure capture. Real boards end long before the
 * move cap does. Index 0 is the engine's empty sentinel.
 */
export function corridor(length, { attacker = 0, defender = 1 } = {}) {
  return Array.from({ length: length + 1 }, (_, id) => ({
    id,
    size: id ? 1 : 0,
    cells: id ? [id] : [],
    owner: id === 0 ? -1 : id === 1 ? attacker : defender,
    dice: id === 0 ? 0 : id === 1 ? length + 10 : 1,
    neighborAreaIds: id ? [id - 1, id + 1].filter(n => n >= 1 && n <= length) : [],
  }));
}
