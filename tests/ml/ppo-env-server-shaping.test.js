import { encodeObservationForInference } from '../../src/arena/encodeObservation.js';
import { createBotState } from '../../src/arena/botState.js';
import { makeShapedEmission } from '../../scripts/ppo-env-server.mjs';
import { createRewardShapingTracker } from '../../scripts/lib/ppo-reward-shaping.mjs';
import { serializeObsFrame, parseObsFrame } from '../../scripts/lib/obs-frame.mjs';
import { episode, maxAreas, mimicBC, observation, stop } from './ppo-env-fixture.js';

const { botState, encoded } = observation();
const meta = { terminal: 1, winner: 2, won: 0, truncated: 0, placement: 0.25 };
const roundTrip = frame => parseObsFrame(serializeObsFrame(frame), { shaped: true });

function shaped(learnerSeat = 0) {
  return makeShapedEmission({
    shapingTracker: createRewardShapingTracker(learnerSeat),
    maxAreas,
    learnerSeat,
  });
}

it('leaves the guard and base wire intact when reward shaping is off', () => {
  const output = makeShapedEmission({ shapingTracker: null, maxAreas, learnerSeat: 0 });
  const guard = vi.fn();
  expect(output.wrapOnTurn(guard)).toBe(guard);
  output.onStart(botState);
  const decision = output.decisionFrame(encoded, botState);
  const terminal = output.terminalFrame(encoded, botState, meta);
  expect(parseObsFrame(serializeObsFrame(decision))).toMatchObject({ shaped: false, terminal: 0 });
  expect(parseObsFrame(serializeObsFrame(terminal))).toMatchObject({ shaped: false, ...meta });
});

it('tracks the acting seat at decisions and the learner seat on terminal', () => {
  const output = shaped(1);
  const state = (acting, learner) => ({
    ...botState,
    myPlayer: 2,
    players: botState.players.map(p => ({ ...p, territories: p.id === 1 ? learner : acting })),
  });
  const decide = (acting, learner) =>
    roundTrip(output.decisionFrame(encoded, state(acting, learner)));
  expect(decide(8, 1)).toMatchObject({ activePlayerId: 2, deltaTerritory: 0, elimsByLearner: 0 });
  expect(decide(11, 7).deltaTerritory).toBe(3);
  expect(decide(6, 3).deltaTerritory).toBe(-5);
  const terminal = output.terminalFrame(encoded, state(99, 0), meta);
  expect(roundTrip(terminal)).toMatchObject({ ...meta, deltaTerritory: -6, shaped: true });
});

it('credits the last turn before a disconnect and clears pending signals on restart', () => {
  const output = shaped();
  const turn = output.wrapOnTurn(() => {
    throw new Error('disconnect');
  });
  const casualty = id => ({ players: [{ id, eliminated: true }] });
  output.decisionFrame(encoded, botState);
  expect(() => turn(42, casualty(1), 0)).toThrow('disconnect');
  expect(output.terminalFrame(encoded, botState, meta).elimsByLearner).toBe(1);
  expect(() => turn(43, casualty(2), 0)).toThrow('disconnect');
  output.onStart(botState);
  expect(output.decisionFrame(encoded, botState)).toMatchObject({
    deltaTerritory: 0,
    elimsByLearner: 0,
  });
  output.onStart(casualty(3));
  expect(() => turn(44, casualty(3), 0)).toThrow('disconnect');
  expect(output.decisionFrame(encoded, botState).elimsByLearner).toBe(0);
});

it('replays a winning match unchanged and reports the final elimination over the wire', async () => {
  const config = { seed: 11, learnerSeat: 0, chooseAction: mimicBC };
  const full = episode(config);
  await new Promise(resolve => setTimeout(resolve, 0));
  const output = shaped();
  const decisions = [];
  const result = episode({
    ...config,
    onObservation: (enc, state) => decisions.push(roundTrip(output.decisionFrame(enc, state))),
    onStart: output.onStart,
    onTurn: output.wrapOnTurn(() => {}),
    terminateOnElimination: true,
  });
  expect(result).toEqual(full);
  expect(result).toMatchObject({
    winner: 0,
    won: 1,
    eliminated: false,
    truncated: false,
    placement: 1,
    seatBeat: [null, 1, 1, 1, 1, 1, 1],
  });
  const state = createBotState(result.finalState, 0);
  const enc = encodeObservationForInference(state, { maxAreas });
  const terminal = roundTrip(
    output.terminalFrame(enc, state, {
      terminal: 1,
      winner: result.winner,
      won: result.won,
      truncated: 0,
      placement: result.placement,
    })
  );
  expect(decisions[0]).toMatchObject({ deltaTerritory: 0, elimsByLearner: 0 });
  expect(decisions.some(d => d.deltaTerritory !== 0)).toBe(true);
  expect(terminal.terminal).toBe(1);
  expect(terminal.elimsByLearner).toBeGreaterThan(0);
  for (const frame of [...decisions, terminal]) {
    expect(Number.isFinite(frame.deltaTerritory)).toBe(true);
    expect(frame.elimsByLearner).toBeGreaterThanOrEqual(0);
  }
}, 30_000);

it('pays a mid-turn kill on the frame after the killing attack, once', () => {
  const output = shaped(botState.myPlayer);
  const victim = (botState.myPlayer + 1) % botState.players.length;
  const bystander = (botState.myPlayer + 2) % botState.players.length;
  const without = (...dead) => ({
    ...botState,
    players: botState.players.map(p => ({ ...p, eliminated: dead.includes(p.id) })),
  });
  const kills = (...dead) =>
    roundTrip(output.decisionFrame(encoded, without(...dead))).elimsByLearner;
  const endTurn = output.wrapOnTurn(() => {});
  output.onStart(botState);
  expect(kills()).toBe(0);
  expect(kills(victim)).toBe(1);
  expect(kills(victim)).toBe(0);
  endTurn(1, without(victim), botState.myPlayer);
  endTurn(2, without(victim, bystander), victim);
  expect(kills(victim, bystander)).toBe(0);
});

it('attaches every kill in a whole match to the attack that made it', () => {
  const output = shaped();
  const frames = [];
  const dead = [];
  const chosen = [];
  const see = (frame, state) => {
    frames.push(frame.elimsByLearner);
    dead.push(state.players.filter(p => p.eliminated && p.id !== 0).length);
  };
  const result = episode({
    seed: 11,
    learnerSeat: 0,
    chooseAction: enc => {
      const action = mimicBC(enc);
      chosen.push(action === stop(enc));
      return action;
    },
    onObservation: (enc, state) => see(output.decisionFrame(enc, state), state),
    onStart: output.onStart,
    onTurn: output.wrapOnTurn(() => {}),
    terminateOnElimination: true,
  });
  const state = createBotState(result.finalState, 0);
  const enc = encodeObservationForInference(state, { maxAreas });
  see(output.terminalFrame(enc, state, meta), state);
  const expected = chosen.map((stopped, i) => (stopped ? 0 : dead[i + 1] - dead[i]));
  expect(frames.slice(1)).toEqual(expected);
  expect(expected.slice(0, -1).some(n => n > 0)).toBe(true);
});
