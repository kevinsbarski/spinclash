import { describe, it, expect } from 'vitest';
import { type InputState } from './types';
import { createInitialState, step, reset } from './match';

const DT = 1 / 60;
const idle: InputState = { move: { x: 0, y: 0 }, dash: false, shield: false };

describe('createInitialState', () => {
  it('places a player and an enemy on opposite sides', () => {
    const s = createInitialState();
    expect(s.tops).toHaveLength(2);
    const player = s.tops.find((t) => t.id === 'player')!;
    const enemy = s.tops.find((t) => t.id === 'enemy')!;
    expect(player).toBeDefined();
    expect(enemy).toBeDefined();
    // opposite sides of the X axis
    expect(Math.sign(player.pos.x)).toBe(-Math.sign(enemy.pos.x));
    // both inside the arena
    expect(Math.hypot(player.pos.x, player.pos.y)).toBeLessThan(s.arenaRadius);
    expect(Math.hypot(enemy.pos.x, enemy.pos.y)).toBeLessThan(s.arenaRadius);
    expect(s.status).toBe('playing');
    expect(s.elapsed).toBe(0);
  });
});

describe('step', () => {
  it('advances elapsed time and returns an event array', () => {
    const s = createInitialState();
    const events = step(s, idle, DT);
    expect(Array.isArray(events)).toBe(true);
    expect(s.elapsed).toBeCloseTo(DT, 6);
  });

  it('a dash input produces a dash event, costs spin, and starts cooldown', () => {
    const s = createInitialState();
    const player = s.tops.find((t) => t.id === 'player')!;
    const spinBefore = player.spin;
    const dashInput: InputState = { move: { x: 1, y: 0 }, dash: true, shield: false };
    const events = step(s, dashInput, DT);
    expect(events.some((e) => e.kind === 'dash' && e.who === 'player')).toBe(true);
    expect(player.spin).toBeLessThan(spinBefore);
    expect(player.dashCooldown).toBeGreaterThan(0);
  });

  it('cannot dash again while on cooldown', () => {
    const s = createInitialState();
    const dashInput: InputState = { move: { x: 1, y: 0 }, dash: true, shield: false };
    step(s, dashInput, DT);
    const events = step(s, dashInput, DT);
    expect(events.some((e) => e.kind === 'dash' && e.who === 'player')).toBe(false);
  });

  it('does not mutate state once the match is over', () => {
    const s = createInitialState();
    s.status = 'won';
    const enemy = s.tops.find((t) => t.id === 'enemy')!;
    const snapshot = enemy.spin;
    const events = step(s, idle, DT);
    expect(events).toEqual([]);
    expect(enemy.spin).toBe(snapshot);
  });

  it("sets status to 'won' when the enemy is KO'd while the player lives", () => {
    const s = createInitialState();
    const enemy = s.tops.find((t) => t.id === 'enemy')!;
    enemy.spin = 0.0001; // will drop below zero via passive drain this tick
    const events = step(s, idle, DT);
    expect(enemy.state).toBe('dead');
    expect(events.some((e) => e.kind === 'ko' && e.who === 'enemy')).toBe(true);
    expect(s.status).toBe('won');
  });

  it("sets status to 'lost' when the player is KO'd while the enemy lives", () => {
    const s = createInitialState();
    const player = s.tops.find((t) => t.id === 'player')!;
    player.spin = 0.0001;
    const events = step(s, idle, DT);
    expect(player.state).toBe('dead');
    expect(s.status).toBe('lost');
    expect(events.some((e) => e.kind === 'ko' && e.who === 'player')).toBe(true);
  });

  it('a ring-out KOs the affected top and emits a ringout event', () => {
    const s = createInitialState();
    const enemy = s.tops.find((t) => t.id === 'enemy')!;
    // shove the enemy outside the arena
    enemy.pos = { x: s.arenaRadius + 2, y: 0 };
    const events = step(s, idle, DT);
    expect(events.some((e) => e.kind === 'ringout' && e.who === 'enemy')).toBe(true);
    expect(enemy.state).toBe('dead');
    expect(s.status).toBe('won');
  });

  it('passively drains spin over time even with no input', () => {
    const s = createInitialState();
    const player = s.tops.find((t) => t.id === 'player')!;
    const before = player.spin;
    for (let i = 0; i < 60; i++) step(s, idle, DT);
    expect(player.spin).toBeLessThan(before);
  });

  it('eventually reaches a decisive result when left to run', () => {
    const s = createInitialState();
    let guard = 0;
    while (s.status === 'playing' && guard < 100000) {
      step(s, idle, DT);
      guard++;
    }
    expect(s.status).not.toBe('playing');
  });
});

describe('reset', () => {
  it('restores a fresh, playable state in place', () => {
    const s = createInitialState();
    s.status = 'lost';
    s.elapsed = 42;
    s.tops[0].spin = 1;
    reset(s);
    expect(s.status).toBe('playing');
    expect(s.elapsed).toBe(0);
    expect(s.tops[0].spin).toBe(s.tops[0].maxSpin);
  });
});
