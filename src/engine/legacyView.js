import { playerSlotCount } from '../ai/playerCount.js';

// The engine and BotState name the same counts differently. Read either, but a
// seat with neither is a renamed field. As a zero it would tell every bot that
// this player owns nothing.
function count(player, engineName, botName) {
  const value = player[engineName] ?? player[botName];
  if (!Number.isFinite(value)) {
    throw new TypeError(`legacyView: player ${player.id} has no ${engineName} or ${botName}`);
  }
  return value;
}

// Both game and arena bots expect a mutable, ID-indexed adjacency matrix and
// at least eight player slots. The arena omits water cells and exact area sizes.
export function legacyView(areas, players, jun, ban, random) {
  const adat = new Array(areas.length);
  for (let id = 0; id < areas.length; id++) {
    const area = areas[id];
    const join = new Array(areas.length).fill(0);
    if (area) {
      for (const n of area.neighborAreaIds ?? area.neighbors) join[n] = 1;
    }
    adat[id] = area
      ? { size: area.size ?? 1, arm: area.owner, dice: area.dice, join }
      : { size: 0, arm: -1, dice: 0, join };
  }

  const slots = playerSlotCount(players.length, adat, adat.length);
  const player = new Array(slots);
  for (let i = 0; i < slots; i++) {
    const p = players[i];
    // Slots past the last seat are padding and really are empty.
    player[i] = {
      area_c: p ? count(p, 'territoryCount', 'territories') : 0,
      dice_c: p ? count(p, 'diceCount', 'totalDice') : 0,
      area_tc: p ? count(p, 'largestGroup', 'connectedTerritories') : 0,
      dice_jun: 0,
      stock: p ? count(p, 'stock', 'reinforcements') : 0,
    };
  }
  while (jun.length < slots) jun.push(jun.length);
  return {
    AREA_MAX: adat.length,
    adat,
    player,
    jun,
    ban,
    area_from: 0,
    area_to: 0,
    random,
    // Older strategies request a refresh. The snapshot already includes area_tc.
    set_area_tc() {},
    get_pn() {
      return this.jun[this.ban];
    },
  };
}

export function legacyMove(view, result) {
  if (result === 0 || !(view.area_from > 0 && view.area_to > 0)) return null;
  return { from: view.area_from, to: view.area_to };
}
