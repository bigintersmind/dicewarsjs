import { useState, useEffect, useRef } from 'preact/hooks';
import { formatWinChance } from '../../game/attackPreview.js';
import { attacksOnFirstPress } from '../../store/PreferencesManager.js';
import { useGameStore } from './useGameStore.js';
import { spokenName, diceCount, newDiceCount, territoryCount } from '../spokenName.js';

/** Speak the same rounded odds and turn-end income as the preview panel. */
function describePreview(preview, rollOnReselect) {
  const { from, to, attackerDice, defenderDice, probability } = preview;
  const { currentReinforcements: now, projectedReinforcements: after } = preview;
  // Readers can omit the punctuation in <1% or >99%.
  const chance = formatWinChance(probability).replace('<', 'less than ').replace('>', 'over ');
  const reward = now === after ? `stay at ${now}` : `rise from ${now} to ${after}`;
  const action = rollOnReselect
    ? 'Select this target again to attack, or press Tab to reach Roll dice.'
    : 'Choose another target or press Tab to reach Roll dice.';
  return (
    `Preview. Territory ${from} with ${diceCount(attackerDice)} against territory ${to} with ${diceCount(defenderDice)}. ` +
    `Your chance to win is ${chance}. On a win, new dice at turn end ${reward}. ${action}`
  );
}

function describeRejection({ areaId, reason, from }) {
  if (reason === 'notANeighbor')
    return `Territory ${from} cannot attack territory ${areaId}: not a neighbor.`;
  return `Territory ${areaId} cannot attack: ${reason === 'oneDie' ? 'only 1 die' : 'no enemy neighbor'}.`;
}

const NO_ATTACKS = 'No attacks available. Press E to end your turn and reinforce.';

/** Territory focus is spoken by BoardFocus. Only turns and rolls belong here. */
export function useAnnouncer(store) {
  const [announcement, setAnnouncement] = useState('');
  const pendingRoll = useRef(null);
  const [screen, awaitingInput, battleResult, rolling] = useGameStore(store, s => [
    s.screen,
    s.awaitingInput,
    s.battleResult,
    s.animationPhase === 'battle',
  ]);
  const [gameState, humanPlayerIndex, playerNames] = useGameStore(store, s => [
    s.gameState,
    s.humanPlayerIndex,
    s.playerNames,
  ]);
  const [selectedFrom, selectedTo] = useGameStore(store, s => [s.selectedFrom, s.selectedTo]);
  const [attackPreview, rollOnReselect, supplyGroup] = useGameStore(store, s => [
    s.attackPreview,
    Boolean(s.attackPreview) && s.preferences?.rollOnReselect !== 'off',
    s.supplyGroup,
  ]);
  const [humanEliminated, gameOverReason, noValidMoves] = useGameStore(store, s => [
    s.humanEliminated,
    s.gameOverReason,
    s.noValidMoves,
  ]);
  const [rejectedPress, oneClick] = useGameStore(store, s => [
    s.rejectedPress,
    attacksOnFirstPress(s.preferences?.oneClickAttack, s.selectedBy),
  ]);

  const onGameScreen = screen === 'playing' || screen === 'gameOver';
  // A bot sets and clears selectedFrom as it rolls. Letting that trigger the turn
  // prompt would overwrite its battle result with “is thinking”.
  const promptSource = awaitingInput === 'selectTo' ? selectedFrom : null;

  // A string already in the region is not spoken again, so a repeated battle
  // line or refused press gets a trailing no-break space.
  const fresh = line => (line === announcement ? `${line}\u00A0` : line);

  function turnPrompt() {
    // Clear on leaving, so a second game can announce identical words.
    if (!onGameScreen || !gameState) return '';
    if (screen === 'gameOver') {
      const { winner } = gameState;
      if (winner !== null) {
        return winner === humanPlayerIndex
          ? 'Game over. You win!'
          : `Game over. ${spokenName(playerNames, winner)} wins!`;
      }
      if (humanEliminated) return 'Game over. You were eliminated.';
      if (gameOverReason === 'turnLimit') return 'Game over. Draw: turn limit reached.';
      return 'Game over.';
    }
    if (humanPlayerIndex === null) return '';
    const current = gameState.turnOrder[gameState.currentPlayerIndex];
    if (current !== humanPlayerIndex) return `${spokenName(playerNames, current)} is thinking.`;
    if (!awaitingInput) return null; // Keep the last roll until the board accepts input.

    if (supplyGroup) {
      const count = supplyGroup.ids.length;
      return `Largest connected group. ${territoryCount(count)} would earn ${newDiceCount(count)} at turn end. Press Escape to return to play.`;
    }
    if (awaitingInput === 'selectFrom') {
      const count = gameState.players[humanPlayerIndex]?.territoryCount || 0;
      const prompt = noValidMoves ? NO_ATTACKS : 'Select a territory to attack from.';
      return `Your turn. You have ${territoryCount(count)}. ${prompt}`;
    }
    if (attackPreview) return describePreview(attackPreview, rollOnReselect);
    const source = gameState.areas?.[promptSource];
    const prefix = source ? `Territory ${promptSource} selected, ${diceCount(source.dice)}. ` : '';
    return `${prefix}Select a neighboring enemy to ${oneClick ? 'attack' : 'preview an attack'}. Use the arrow keys or Tab to move.`;
  }

  useEffect(() => {
    const prompt = turnPrompt();
    if (prompt !== null) setAnnouncement(prompt);
  }, [
    screen,
    awaitingInput,
    gameState?.currentPlayerIndex,
    humanPlayerIndex,
    playerNames,
    gameState?.winner,
    gameState?.phase,
    promptSource,
    oneClick,
    attackPreview,
    rollOnReselect,
    supplyGroup,
    humanEliminated,
    gameOverReason,
    noValidMoves,
  ]);

  // Compose the result while both selected IDs and the post-attack board are
  // available. Read it on settlement, after BoardFocus shows the new owners.
  // Only a later board of the same match reads it, so abandoned rolls stay silent.
  // A bot battle the human isn't part of has no line, or just an elimination. It
  // leaves the region alone until it settles, so nothing cuts off an earlier line.
  useEffect(() => {
    const pending = pendingRoll.current;
    pendingRoll.current = null;
    const settled =
      pending && onGameScreen && sameMatch(pending.board, gameState) ? pending.line : null;

    if (!battleResult) {
      if (!settled) return;
      // A settle and a turn change can land in the same render. Append the
      // prompt queued by the first effect only when it introduces a new turn.
      if (
        screen === 'gameOver' ||
        pending.board.currentPlayerIndex !== gameState.currentPlayerIndex
      ) {
        setAnnouncement(queued =>
          fresh(queued && queued !== announcement ? `${settled} ${queued}` : settled)
        );
        return;
      }
      const prompt =
        awaitingInput !== 'selectFrom'
          ? ''
          : noValidMoves
            ? ` ${NO_ATTACKS}`
            : ' Choose another stack or press E to end your turn.';
      setAnnouncement(fresh(settled + prompt));
      return;
    }
    if (!onGameScreen) return;
    const line = describeBattle(
      battleResult,
      gameState,
      selectedFrom,
      selectedTo,
      humanPlayerIndex,
      playerNames
    );
    if (rolling) {
      pendingRoll.current = { board: gameState, line };
      // The AI loop clears a roll and writes its next one with no await
      // between, so both land here. Speak the roll that just settled.
      if (settled) setAnnouncement(fresh(settled));
      else if (isHeard(battleResult, humanPlayerIndex)) setAnnouncement('Rolling dice.');
    } else if (line) {
      setAnnouncement(line);
    }
    // A screen change by itself must never replay an old battle.
  }, [battleResult]);

  useEffect(() => {
    if (rejectedPress) setAnnouncement(fresh(describeRejection(rejectedPress)));
  }, [rejectedPress]);

  return announcement;
}

// Immutable history shares entries by identity, even when retries share a seed.
// Without history, only the original board can settle the roll.
function sameMatch(earlier, later) {
  if (earlier === later) return true;
  const seen = earlier?.history?.length ?? 0;
  return seen > 0 && later?.history?.[seen - 1] === earlier.history[seen - 1];
}

/** A player hears the battles they are part of. A spectator hears every one. */
function isHeard({ attacker, defender }, humanPlayerIndex) {
  return humanPlayerIndex == null || attacker === humanPlayerIndex || defender === humanPlayerIndex;
}

function describeBattle(
  battleResult,
  gameState,
  selectedFrom,
  selectedTo,
  humanPlayerIndex,
  playerNames
) {
  const atkTotal = battleResult.attackerRoll?.total ?? 0;
  const defTotal = battleResult.defenderRoll?.total ?? 0;
  const outcome = battleResult.success ? 'Success' : 'Failed';
  const rolls = `rolled ${atkTotal} vs ${defTotal}. ${outcome}.`;
  const bare = `Attack: ${rolls}`;

  // The defending seat is no longer on the land after a capture.
  // Read the original owners from the result and the counts from the new board.
  const { attacker, defender } = battleResult;
  const eliminated = gameState?.players?.[defender]?.eliminated
    ? `${spokenName(playerNames, defender)} was eliminated.`
    : null;
  if (humanPlayerIndex == null) {
    const [who, whom] = [attacker, defender].map(seat => spokenName(playerNames, seat));
    const line = `${who} attacks ${whom} on territory ${selectedTo}: ${rolls}`;
    return eliminated ? `${line} ${eliminated}` : line;
  }
  if (!isHeard(battleResult, humanPlayerIndex)) return eliminated;

  const from = selectedFrom != null ? gameState?.areas?.[selectedFrom] : null;
  const to = selectedTo != null ? gameState?.areas?.[selectedTo] : null;

  if (attacker === humanPlayerIndex) {
    if (battleResult.success && to)
      return `${bare} Territory ${selectedTo} is yours, ${diceCount(to.dice)}.`;
    if (!battleResult.success && from)
      return `${bare} Territory ${selectedFrom} is down to ${diceCount(from.dice)}.`;
    return bare;
  }

  if (to) {
    const fate = battleResult.success
      ? `Territory ${selectedTo} lost.`
      : `Territory ${selectedTo} holds.`;
    const who = spokenName(playerNames, attacker);
    return `${who} attacks your territory ${selectedTo}: ${rolls} ${fate}`;
  }
  return bare;
}
