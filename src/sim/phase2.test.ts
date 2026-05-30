import { describe, it, expect } from 'vitest';
import { TUNING, type InputState } from './types';
import { createTop, passiveDecayMul } from './top';
import { typeMultiplier } from './physics';
import {
  createInitialState,
  createMatch,
  nextRound,
  step,
  stepMatch,
  triggerSpecial,
} from './match';

const idle: InputState = { move: { x: 0, y: 0 }, dash: false, shield: false };
const DT = 1 / 60;

describe('type triangle (typeMultiplier)', () => {
  it('follows ATTACK > STAMINA > DEFENSE > ATTACK as a soft edge', () => {
    expect(typeMultiplier('attack', 'stamina')).toBeGreaterThan(1);
    expect(typeMultiplier('stamina', 'defense')).toBeGreaterThan(1);
    expect(typeMultiplier('defense', 'attack')).toBeGreaterThan(1);
    // and the reverse direction is the weak side
    expect(typeMultiplier('stamina', 'attack')).toBeLessThan(1);
    expect(typeMultiplier('defense', 'stamina')).toBeLessThan(1);
    expect(typeMultiplier('attack', 'defense')).toBeLessThan(1);
  });

  it('balance is neutral both ways', () => {
    expect(typeMultiplier('balance', 'attack')).toBe(1);
    expect(typeMultiplier('stamina', 'balance')).toBe(1);
  });
});

describe('stamina type', () => {
  it('drains slower than attack and has the biggest tank', () => {
    expect(passiveDecayMul('stamina')).toBeLessThan(passiveDecayMul('attack'));
    const st = createTop({ id: 'player', type: 'stamina' });
    expect(st.maxSpin).toBeGreaterThan(TUNING.maxSpin);
    expect(st.specialCharge).toBe(0);
  });
});

describe('Spirit move (triggerSpecial)', () => {
  it('lunges toward the opponent and drains them when in range', () => {
    const s = createInitialState('attack', 'stamina');
    const self = s.tops.find((t) => t.id === 'player')!;
    const opp = s.tops.find((t) => t.id === 'enemy')!;
    self.pos = { x: 0, y: 0 };
    opp.pos = { x: 1, y: 0 }; // within specialShockRadius
    const before = opp.spin;

    const events = triggerSpecial(self, opp);

    expect(events.some((e) => e.kind === 'special' && e.who === 'player')).toBe(true);
    expect(self.vel.x).toBeGreaterThan(0); // lunged toward +x
    expect(opp.spin).toBeLessThan(before); // shockwave drained the opponent
  });

  it('still lunges but deals no damage when the opponent is out of range', () => {
    const s = createInitialState();
    const self = s.tops.find((t) => t.id === 'player')!;
    const opp = s.tops.find((t) => t.id === 'enemy')!;
    self.pos = { x: 0, y: 0 };
    opp.pos = { x: 5, y: 0 }; // beyond shock radius
    const before = opp.spin;
    triggerSpecial(self, opp);
    expect(opp.spin).toBe(before);
  });
});

describe('special charge', () => {
  it('builds up for both tops on a collision', () => {
    const s = createInitialState();
    const p = s.tops.find((t) => t.id === 'player')!;
    const e = s.tops.find((t) => t.id === 'enemy')!;
    // overlap them with closing velocity so resolveCollision fires
    p.pos = { x: 0, y: 0 };
    e.pos = { x: 0.9, y: 0 };
    p.vel = { x: 5, y: 0 };
    e.vel = { x: -5, y: 0 };
    const before = p.specialCharge;
    step(s, idle, DT);
    expect(p.specialCharge).toBeGreaterThan(before);
  });

  it('a special input consumes a full charge', () => {
    const s = createInitialState();
    const p = s.tops.find((t) => t.id === 'player')!;
    const e = s.tops.find((t) => t.id === 'enemy')!;
    p.specialCharge = 1;
    p.pos = { x: 0, y: 0 };
    e.pos = { x: 6, y: 0 }; // far enough that the lunge can't cause a re-charging collision this tick
    const events = step(s, { ...idle, special: true }, DT);
    expect(events.some((ev) => ev.kind === 'special')).toBe(true);
    expect(p.specialCharge).toBe(0);
  });
});

describe('match flow (best of 3)', () => {
  const toFighting = (m: ReturnType<typeof createMatch>): void => {
    let g = 0;
    while (m.phase === 'launch' && g < 2000) {
      stepMatch(m, idle, true, DT);
      g++;
    }
  };

  it('starts in the launch phase and proceeds to fighting after both lock', () => {
    const m = createMatch('balance', 'attack');
    expect(m.phase).toBe('launch');
    toFighting(m);
    expect(m.phase).toBe('fighting');
  });

  it('awards a round, auto-advances, and ends the match at 2 wins', () => {
    const m = createMatch('attack', 'stamina', 2);

    // round 1
    toFighting(m);
    m.game.tops.find((t) => t.id === 'enemy')!.spin = 0.0001;
    stepMatch(m, idle, false, DT);
    expect(m.score.player).toBe(1);
    expect(m.phase).toBe('roundOver');

    // auto-advance to round 2
    let g = 0;
    while (m.phase === 'roundOver' && g < 2000) {
      stepMatch(m, idle, false, DT);
      g++;
    }
    expect(m.phase).toBe('launch');
    expect(m.round).toBe(2);

    // round 2 -> match point
    toFighting(m);
    m.game.tops.find((t) => t.id === 'enemy')!.spin = 0.0001;
    stepMatch(m, idle, false, DT);
    expect(m.score.player).toBe(2);
    expect(m.phase).toBe('matchOver');
    expect(m.matchWinner).toBe('player');
  });

  it('nextRound resets the round game and returns to launch', () => {
    const m = createMatch('defense', 'attack');
    toFighting(m);
    nextRound(m);
    expect(m.phase).toBe('launch');
    expect(m.round).toBe(2);
    expect(m.game.status).toBe('playing');
  });
});
