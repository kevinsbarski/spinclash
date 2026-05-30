import { describe, it, expect } from 'vitest';
import { TUNING, type InputState, type Top, type TopType } from './types';
import { integrateMovement, applyBowlAndRingout, resolveCollision } from './physics';

function makeTop(over: Partial<Top> = {}): Top {
  return {
    id: 'player',
    type: 'balance',
    pos: { x: 0, y: 0 },
    vel: { x: 0, y: 0 },
    spin: TUNING.maxSpin,
    maxSpin: TUNING.maxSpin,
    radius: TUNING.topRadius,
    mass: TUNING.baseMass,
    state: 'spinning',
    dashCooldown: 0,
    shielding: false,
    angle: 0,
    specialCharge: 0,
    dealMul: 1,
    takeMul: 1,
    speedMul: 1,
    lifesteal: 0,
    dashCdMul: 1,
    ringoutRisk: 1,
    partDecayMul: 1,
    contactTimer: 0,
    ...over,
  };
}

const noInput: InputState = { move: { x: 0, y: 0 }, dash: false, shield: false };
const len = (v: { x: number; y: number }) => Math.hypot(v.x, v.y);

describe('integrateMovement', () => {
  it('eases velocity toward the target (does not snap instantly at small dt)', () => {
    const top = makeTop();
    const input: InputState = { move: { x: 1, y: 0 }, dash: false, shield: false };
    integrateMovement(top, input, 1 / 60);
    // moved toward +x but nowhere near maxSpeed after a single 1/60 tick
    expect(top.vel.x).toBeGreaterThan(0);
    expect(top.vel.x).toBeLessThan(TUNING.maxSpeed);
  });

  it('approaches maxSpeed over many ticks when holding a direction', () => {
    const top = makeTop();
    const input: InputState = { move: { x: 1, y: 0 }, dash: false, shield: false };
    for (let i = 0; i < 300; i++) integrateMovement(top, input, 1 / 60);
    expect(top.vel.x).toBeGreaterThan(TUNING.maxSpeed * 0.9);
    expect(top.vel.x).toBeLessThanOrEqual(TUNING.maxSpeed + 1e-6);
  });

  it('friction decays velocity toward zero when there is no input', () => {
    const top = makeTop({ vel: { x: 5, y: 0 } });
    const before = len(top.vel);
    integrateMovement(top, noInput, 1 / 60);
    expect(len(top.vel)).toBeLessThan(before);
    for (let i = 0; i < 600; i++) integrateMovement(top, noInput, 1 / 60);
    expect(len(top.vel)).toBeLessThan(0.05);
  });

  it('integrates position from velocity', () => {
    // Holding a direction so velocity is sustained while we integrate position.
    const right: InputState = { move: { x: 1, y: 0 }, dash: false, shield: false };
    const top = makeTop({ vel: { x: 3, y: 0 } });
    const before = top.pos.x;
    integrateMovement(top, right, 1 / 60);
    expect(top.pos.x).toBeGreaterThan(before); // moved along +x
  });

  it('diagonal movement never exceeds maxSpeed (input pre-normalized)', () => {
    const top = makeTop();
    const d = Math.SQRT1_2;
    const input: InputState = { move: { x: d, y: d }, dash: false, shield: false };
    for (let i = 0; i < 600; i++) integrateMovement(top, input, 1 / 60);
    expect(len(top.vel)).toBeLessThanOrEqual(TUNING.maxSpeed + 1e-6);
  });

  it('ticks the dash cooldown down over time', () => {
    const top = makeTop({ dashCooldown: 1.0 });
    integrateMovement(top, noInput, 0.5);
    expect(top.dashCooldown).toBeCloseTo(0.5, 5);
  });
});

describe('applyBowlAndRingout', () => {
  it('pulls velocity inward (toward center)', () => {
    const top = makeTop({ pos: { x: 3, y: 0 }, vel: { x: 0, y: 0 } });
    applyBowlAndRingout(top, TUNING.arenaRadius);
    expect(top.vel.x).toBeLessThan(0); // pulled back toward center (-x)
  });

  it('pull is stronger near the rim than near the center', () => {
    const near = makeTop({ pos: { x: 1, y: 0 } });
    const far = makeTop({ pos: { x: 5, y: 0 } });
    applyBowlAndRingout(near, TUNING.arenaRadius);
    applyBowlAndRingout(far, TUNING.arenaRadius);
    expect(Math.abs(far.vel.x)).toBeGreaterThan(Math.abs(near.vel.x));
  });

  it('fires a ringout event past the arena radius', () => {
    const top = makeTop({ pos: { x: TUNING.arenaRadius + 1, y: 0 } });
    const ev = applyBowlAndRingout(top, TUNING.arenaRadius);
    expect(ev).not.toBeNull();
    expect(ev?.kind).toBe('ringout');
    if (ev?.kind === 'ringout') expect(ev.who).toBe('player');
  });

  it('does not fire a ringout while inside the arena', () => {
    const top = makeTop({ pos: { x: TUNING.arenaRadius - 1, y: 0 } });
    expect(applyBowlAndRingout(top, TUNING.arenaRadius)).toBeNull();
  });
});

describe('resolveCollision', () => {
  it('returns null when the tops do not overlap', () => {
    const a = makeTop({ id: 'player', pos: { x: -5, y: 0 } });
    const b = makeTop({ id: 'enemy', pos: { x: 5, y: 0 } });
    expect(resolveCollision(a, b)).toBeNull();
  });

  it('emits an impact event on overlap with closing velocity', () => {
    const a = makeTop({ id: 'player', pos: { x: -0.4, y: 0 }, vel: { x: 4, y: 0 } });
    const b = makeTop({ id: 'enemy', pos: { x: 0.4, y: 0 }, vel: { x: 0, y: 0 } });
    const ev = resolveCollision(a, b);
    expect(ev).not.toBeNull();
    expect(ev?.kind).toBe('impact');
    if (ev?.kind === 'impact') expect(ev.strength).toBeGreaterThan(0);
  });

  it('conserves momentum (equal masses: symmetric impulse exchange)', () => {
    const a = makeTop({ id: 'player', pos: { x: -0.4, y: 0 }, vel: { x: 4, y: 0 }, mass: 1 });
    const b = makeTop({ id: 'enemy', pos: { x: 0.4, y: 0 }, vel: { x: 0, y: 0 }, mass: 1 });
    const pBefore = a.mass * a.vel.x + b.mass * b.vel.x;
    resolveCollision(a, b);
    const pAfter = a.mass * a.vel.x + b.mass * b.vel.x;
    expect(pAfter).toBeCloseTo(pBefore, 5);
  });

  it('the lighter top gains more speed from the same impact', () => {
    const heavy = makeTop({ id: 'player', pos: { x: -0.4, y: 0 }, vel: { x: 4, y: 0 }, mass: 3 });
    const light = makeTop({ id: 'enemy', pos: { x: 0.4, y: 0 }, vel: { x: 0, y: 0 }, mass: 1 });
    resolveCollision(heavy, light);
    expect(Math.abs(light.vel.x)).toBeGreaterThan(Math.abs(heavy.vel.x - 4));
  });

  it('separates overlapping tops via positional correction', () => {
    const a = makeTop({ id: 'player', pos: { x: -0.1, y: 0 }, vel: { x: 1, y: 0 } });
    const b = makeTop({ id: 'enemy', pos: { x: 0.1, y: 0 }, vel: { x: 0, y: 0 } });
    const before = Math.hypot(b.pos.x - a.pos.x, b.pos.y - a.pos.y);
    resolveCollision(a, b);
    const after = Math.hypot(b.pos.x - a.pos.x, b.pos.y - a.pos.y);
    expect(after).toBeGreaterThan(before);
  });

  it('drains the defenders spin on impact', () => {
    const a = makeTop({ id: 'player', pos: { x: -0.4, y: 0 }, vel: { x: 4, y: 0 } });
    const b = makeTop({ id: 'enemy', pos: { x: 0.4, y: 0 }, vel: { x: 0, y: 0 } });
    const bSpinBefore = b.spin;
    resolveCollision(a, b);
    expect(b.spin).toBeLessThan(bSpinBefore);
  });

  it('applies the type matrix: attack vs defense differs from balance vs balance', () => {
    // attack -> defense multiplier (0.8) vs balance -> balance (1.0)
    const atk = makeTop({ id: 'player', type: 'attack' as TopType, pos: { x: -0.4, y: 0 }, vel: { x: 4, y: 0 }, mass: 1 });
    const def = makeTop({ id: 'enemy', type: 'defense' as TopType, pos: { x: 0.4, y: 0 }, vel: { x: 0, y: 0 }, mass: 1, spin: 100, maxSpin: 100 });
    const defBefore = def.spin;
    resolveCollision(atk, def);
    const defLoss = defBefore - def.spin;

    const ba = makeTop({ id: 'player', type: 'balance', pos: { x: -0.4, y: 0 }, vel: { x: 4, y: 0 }, mass: 1 });
    const bb = makeTop({ id: 'enemy', type: 'balance', pos: { x: 0.4, y: 0 }, vel: { x: 0, y: 0 }, mass: 1, spin: 100, maxSpin: 100 });
    const bbBefore = bb.spin;
    resolveCollision(ba, bb);
    const bbLoss = bbBefore - bb.spin;

    // attack(0.8) deals less to defense than balance(1.0) deals to balance
    expect(defLoss).toBeLessThan(bbLoss);
  });

  it('shielding reduces the spin drain the defender takes', () => {
    const a1 = makeTop({ id: 'player', pos: { x: -0.4, y: 0 }, vel: { x: 4, y: 0 } });
    const b1 = makeTop({ id: 'enemy', pos: { x: 0.4, y: 0 }, vel: { x: 0, y: 0 }, shielding: false });
    const before1 = b1.spin;
    resolveCollision(a1, b1);
    const lossNoShield = before1 - b1.spin;

    const a2 = makeTop({ id: 'player', pos: { x: -0.4, y: 0 }, vel: { x: 4, y: 0 } });
    const b2 = makeTop({ id: 'enemy', pos: { x: 0.4, y: 0 }, vel: { x: 0, y: 0 }, shielding: true });
    const before2 = b2.spin;
    resolveCollision(a2, b2);
    const lossShield = before2 - b2.spin;

    expect(lossShield).toBeLessThan(lossNoShield);
  });

  it('skips the impulse when the tops are separating', () => {
    const a = makeTop({ id: 'player', pos: { x: -0.4, y: 0 }, vel: { x: -2, y: 0 } });
    const b = makeTop({ id: 'enemy', pos: { x: 0.4, y: 0 }, vel: { x: 2, y: 0 } });
    const ev = resolveCollision(a, b);
    expect(ev).toBeNull(); // overlapping but separating -> no impact event
  });

  it('does nothing when one top is dead', () => {
    const a = makeTop({ id: 'player', pos: { x: -0.4, y: 0 }, vel: { x: 4, y: 0 } });
    const b = makeTop({ id: 'enemy', pos: { x: 0.4, y: 0 }, state: 'dead' });
    expect(resolveCollision(a, b)).toBeNull();
  });
});
