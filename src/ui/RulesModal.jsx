import { useRef } from 'preact/hooks';
import { useEscape } from './hooks/navigation.js';
import { useGameStore } from './hooks/useGameStore.js';
import { TableIcon } from './tabletopIcons.jsx';
import {
  GoalFigure,
  AttackFigure,
  BattleFigure,
  ReinforceFigure,
  TipsFigure,
} from './rulesArt.jsx';
import {
  BOARD_HINTS_LABEL,
  DICE_STYLE_LABEL,
  ONE_CLICK_ATTACK_LABEL,
  ROLL_ON_RESELECT_LABEL,
} from './SettingsPanel.jsx';

import { TableDialog } from './TableDialog.jsx';

const RULES_SECTIONS = [
  {
    id: 'goal',
    eyebrow: 'Goal',
    heading: 'Take the whole board',
    Figure: GoalFigure,
    body: 'Conquer every territory to win. If nobody wins by the turn limit, it’s a draw. Open Turn order to compare every player’s Land and Stock.',
  },
  {
    id: 'attack',
    eyebrow: 'Attack',
    heading: 'Check the odds, then attack',
    Figure: AttackFigure,
    body: `Pick one of your territories with at least 2 dice, then an adjacent enemy. The preview below the board shows your win chance and how many new dice you’d earn at turn end, before and after a capture.`,
    bullets: [
      'With a mouse, point at an enemy to see the preview and click to attack.',
      'With touch or a keyboard, select an enemy to open the preview. Choose another to compare targets. Then select the same target again or choose Roll dice to attack.',
      `Change “${ONE_CLICK_ATTACK_LABEL}” in Settings to always preview first, or to attack with one tap. Turn off “${ROLL_ON_RESELECT_LABEL}” to require the Roll dice button once a preview is open.`,
    ],
  },
  {
    id: 'battle',
    eyebrow: 'Battle',
    heading: 'Beat the defender’s total',
    Figure: BattleFigure,
    body: 'Both sides roll and add their dice. Ties go to the defender. Win and move all but one die into the captured territory. Lose and your stack drops to one die.',
    bullets: [
      'In Custom, “Your luck” adds one die for Lucky or two for Very lucky. On attack and defense, drop that many of your lowest rolls.',
      'Preview odds for 3 dice against 2 are 78% with fair dice, 89% with Lucky and 95% with Very lucky.',
    ],
  },
  {
    id: 'reinforce',
    eyebrow: 'Reinforce',
    heading: 'Stay connected',
    Figure: ReinforceFigure,
    body: 'Attack as often as you like. Choose End turn to earn one new die per territory in your largest connected group. Select Largest group to highlight it. New dice land at random. Each territory holds 8 dice at most. Extras wait in Stock.',
  },
  {
    id: 'tips',
    eyebrow: 'Tips',
    heading: 'Read the board',
    Figure: TipsFigure,
    bullets: [
      `The number at the foot of each stack counts its dice. Small screens and crowded maps show just the number. To hide the dice everywhere, change ${DICE_STYLE_LABEL} in Settings.`,
      `Enable ${BOARD_HINTS_LABEL} in Settings for dotted outlines around playable stacks and targets. With Show connections on, solid lines mark existing links and dashed lines show what a capture would connect.`,
      'Choose Clear, press Escape or click water to cancel your selection. In Largest group view, this first restores any preview. You can also cancel by selecting the same stack again.',
      'Keyboard players can Tab through their territories and eligible targets. Move with the arrow keys and select with Enter or Space. Tab from a previewed target to Roll dice. If Tab skips buttons on your Mac, use Option-Tab. Press E for End turn.',
    ],
  },
];

function CreditLink({ href, children }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

export function RulesModal({ store, onClose }) {
  const [open] = useGameStore(store, s => [s.rulesOpen]);
  const scrollRef = useRef(null);

  useEscape(open && onClose, true);

  if (!open) return null;

  return (
    <TableDialog store={store} kind="rules" onClose={onClose} initialFocus={scrollRef} recoverFocus>
      <header className="dw-rules-header">
        <h2 id="dw-rules-title">How to play</h2>
        <button
          type="button"
          className="dw-rules-close"
          onClick={onClose}
          aria-label="Close how to play"
        >
          <TableIcon name="clear" />
        </button>
      </header>

      <div
        ref={scrollRef}
        className="dw-rules-scroll"
        role="region"
        tabIndex={0}
        aria-label="The rules, in five parts"
      >
        {RULES_SECTIONS.map(({ id, Figure, eyebrow, heading, body, bullets }) => (
          <section key={id} className="dw-rules-sec">
            <div className="dw-rules-fig">
              <Figure />
            </div>
            <div>
              <div className="dw-rules-eyebrow">{eyebrow}</div>
              <h3>{heading}</h3>
              {body && <p>{body}</p>}
              {bullets && (
                <ul>
                  {bullets.map(tip => (
                    <li key={tip}>{tip}</li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        ))}
        <p className="dw-rules-credits">
          Dice Wars was created by{' '}
          <CreditLink href="https://www.gamedesign.jp/games/dicewars/">GAMEDESIGN</CreditLink>. This
          fan remake grew out of{' '}
          <CreditLink href="https://github.com/chrisraff/dicewarsjs">
            Chris Raff’s JavaScript version
          </CreditLink>
          . Sounds by <CreditLink href="https://kenney.nl">Kenney</CreditLink>.
        </p>
      </div>
      <button type="button" className="tt-button tt-gold" onClick={onClose}>
        Got it
      </button>
    </TableDialog>
  );
}
