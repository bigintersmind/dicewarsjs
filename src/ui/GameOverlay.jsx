import { areaElementId } from '../controller/KeyboardController.js';
import { formatWinChance } from '../game/attackPreview.js';
import { attacksOnFirstPress } from '../store/PreferencesManager.js';
import { useGameStore } from './hooks/useGameStore.js';
import { diceCount, newDiceCount } from './spokenName.js';
import { seatLabel } from './SupplyStatus.jsx';
import { StackIcon } from './StackIcon.jsx';
import { TableIcon, seatColor } from './tabletopIcons.jsx';

function Forecast({ preview, names, prefs }) {
  const colorBlind = prefs.colorBlindMode;
  const {
    attacker,
    defender,
    attackerDice,
    defenderDice,
    probability,
    currentReinforcements,
    projectedReinforcements,
  } = preview;
  const name = seatLabel(names, defender);
  const chance = formatWinChance(probability);
  function fighter(owner, count, label) {
    return (
      <span className="tt-fighter" style={{ '--seat': seatColor(owner, colorBlind) }}>
        <StackIcon owner={owner} count={count} colorBlind={colorBlind} mode="number" />
        <b title={label}>{label}</b>
      </span>
    );
  }
  return (
    <div className="tt-forecast" role="group" aria-label="Attack preview">
      <span id="dw-forecast" className="sr-only">
        Your {diceCount(attackerDice)} against {name} with {diceCount(defenderDice)}. Win chance{' '}
        {chance}. New dice at turn end: {currentReinforcements} now, {projectedReinforcements} on a
        win.
      </span>
      <div className="tt-fighters" aria-hidden="true">
        {fighter(attacker, attackerDice, 'You')}
        <TableIcon name="swords" />
        {fighter(defender, defenderDice, name)}
      </div>
      <div className="tt-chance" aria-hidden="true">
        <span className="tt-label">Win chance</span>
        <strong>{chance}</strong>
        <span className="tt-meter" style={{ background: seatColor(defender, colorBlind) }}>
          <i
            style={{ width: `${100 * probability}%`, background: seatColor(attacker, colorBlind) }}
          />
        </span>
      </div>
      <div className="tt-impact" aria-hidden="true">
        <span className="tt-label">New dice at turn end</span>
        <div>
          <strong>+{currentReinforcements}</strong>
          <TableIcon name="next" />
          <strong>+{projectedReinforcements}</strong>
          <small>on win</small>
        </div>
      </div>
    </div>
  );
}

function status(icon, heading, description) {
  return (
    <div className="tt-status">
      <TableIcon name={icon} />
      <div>
        <strong>{heading}</strong>
        <p>{description}</p>
      </div>
    </div>
  );
}

function targetHint(prefs, selectedBy) {
  if (attacksOnFirstPress(prefs.oneClickAttack, selectedBy))
    return selectedBy === 'mouse'
      ? 'Point at an adjacent enemy to see the odds. Click to attack.'
      : 'Select an adjacent enemy to attack.';
  return prefs.rollOnReselect !== 'off'
    ? 'Select an adjacent enemy to preview, then again to roll.'
    : 'Select an adjacent enemy to preview the attack.';
}

function turnPrompt(props, rolling, noAttacks, selectedBy) {
  const { game, current, human, names, group, awaiting, prefs, reinforcingSeat } = props;
  if (group) {
    const n = group.ids.length;
    return status(
      'link',
      n === 1 ? '1 connected land' : `${n} connected lands`,
      'Each earns one new die at turn end, placed at random.'
    );
  }
  if (rolling) return status('roll', 'Rolling dice…', 'Ties go to the defender.');
  const turn = current === human ? null : seatLabel(names, current);
  if (game.winner != null)
    return status('crown', turn ? `${turn} wins!` : 'You win!', 'All territories conquered.');

  // During reinforcement the engine has already advanced to the next seat (#252).
  if (reinforcingSeat != null) {
    if (reinforcingSeat === human)
      return status('link', 'Reinforcing…', 'Placing dice on your territories.');
    return status(
      'link',
      `${seatLabel(names, reinforcingSeat)} is reinforcing…`,
      'Placing dice on their territories.'
    );
  }
  if (turn)
    return status(
      'target',
      `${turn} is thinking…`,
      human === null ? 'Watching the game' : 'Waiting for your turn'
    );
  if (!awaiting) return status('target', 'Your turn', 'Getting the board ready…');
  if (awaiting === 'selectTo')
    return status('target', 'Choose a target', targetHint(prefs, selectedBy));

  const last = game.history?.at(-1);
  if (last?.type === 'ATTACK' && last.result) {
    const { success, attackerRoll, defenderRoll } = last.result;
    return status(
      'swords',
      `${success ? 'Captured' : 'Defender held'} · ${attackerRoll.total} to ${defenderRoll.total}`,
      noAttacks
        ? 'No attacks available. End your turn to reinforce.'
        : 'Choose another stack or end your turn.'
    );
  }
  if (noAttacks) return status('end', 'No attacks available', 'End your turn to reinforce.');
  return status(
    'target',
    'Choose your stack',
    'Pick one of your territories with at least two dice.'
  );
}

// Keyboard activation removes the pressed control. Return to a real territory
// before it disappears, so the player can keep moving with the arrow keys.
function returnToBoard(event, id) {
  if (event.detail === 0 && id != null) {
    document.getElementById(areaElementId(id))?.focus({ preventScroll: true });
  }
}

export function GameOverlay(props) {
  const {
    store,
    controller,
    game,
    names,
    current,
    human,
    prefs,
    awaiting,
    pendingAttack,
    hoveredAttack,
    group,
    rollRef,
  } = props;
  const [noAttacks, rolling, source, selectedBy] = useGameStore(store, s => [
    s.noValidMoves,
    s.animationPhase === 'battle',
    s.selectedFrom,
    s.selectedBy,
  ]);
  const preview = group ? null : pendingAttack;
  // Hovering shows the odds alone. The click on the board is the attack.
  const shown = group ? null : (pendingAttack ?? hoveredAttack);
  const own = current === human;
  const inspecting = group || (own && awaiting === 'selectTo');
  // Hover odds come and go. Keep Clear above the dock throughout, so it never
  // moves as the mouse reaches for it.
  const hovering =
    own && awaiting === 'selectTo' && attacksOnFirstPress(prefs.oneClickAttack, selectedBy);
  const clearAbove = pendingAttack || shown || hovering;
  const showKey = shown && prefs.showConnections !== 'off';
  const returnArea = group ? (pendingAttack?.to ?? source ?? group.ids[0]) : source;
  const clear = inspecting && (
    <button
      type="button"
      className="tt-clear"
      data-return-area={returnArea}
      onClick={event => {
        returnToBoard(event, returnArea);
        controller.cancelSelection();
      }}
      title={group ? 'Hide largest group (Esc)' : 'Clear selection (Esc)'}
    >
      <TableIcon name="clear" />
      Clear
    </button>
  );

  return (
    <>
      <div className="tt-dock" data-rolling={rolling || undefined} data-acting={own || undefined}>
        {shown && <Forecast preview={shown} names={names} prefs={prefs} />}
        {preview && (
          <button
            type="button"
            aria-describedby="dw-forecast"
            data-return-area={source}
            className="tt-action tt-gold"
            onClick={event => {
              returnToBoard(event, preview.to);
              controller.confirmAttack();
            }}
          >
            <TableIcon name="roll" />
            Roll dice
          </button>
        )}
        {!shown && (
          <>
            {turnPrompt(props, rolling, noAttacks, selectedBy)}
            {rolling && <div className="tt-roll-zone" ref={rollRef} aria-hidden="true" />}
            {/* Keep Clear above the dock while inspecting a pending attack.
                Otherwise a second tap on Clear would land on Roll dice. */}
            {!clearAbove && clear}
            {own && (!inspecting || pendingAttack) && awaiting && (
              <span className="tt-income">
                <TableIcon name="roll" />
                {`+${newDiceCount(game.players[current].largestGroup)} at turn end`}
              </span>
            )}
          </>
        )}
        {own && (
          <button
            type="button"
            className={`tt-action dw-end-turn${preview ? '' : ' tt-gold'}`}
            aria-disabled={awaiting ? undefined : 'true'}
            aria-keyshortcuts={awaiting ? 'E' : undefined}
            title={awaiting ? 'End turn (E)' : undefined}
            onClick={awaiting ? controller.endHumanTurn : undefined}
          >
            End turn
            <TableIcon name="end" />
          </button>
        )}
      </div>
      {clearAbove && (
        <div className="tt-guide">
          {showKey && shown.links.length > 0 && <span>Connected</span>}
          {showKey && shown.newLinks.length > 0 && <span className="tt-bridge">If captured</span>}
          {clear}
        </div>
      )}
    </>
  );
}
