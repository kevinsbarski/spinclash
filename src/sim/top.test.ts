import { describe, it, expect } from 'vitest';
import { TUNING, type Top } from './types';
import { createTop, updateTopState } from './top';

describe('createTop', () => {
  it('builds a full spinning top at full spin', () => {
    const t = createTop({ id: 'player', type: 'balance' });
    expect(t.id).toBe('player');
    expect(t.state).toBe('spinning');
    expect(t.spin).toBe(t.maxSpin);
    expect(t.spin).toBeGreaterThan(0);
    expect(t.vel).toEqual({ x: 0, y: 0 });
    expect(t.dashCooldown).toBe(0);
    expect(t.shielding).toBe(false);
  });

  it('honors a provided start position (copied, not aliased)', () => {
    const pos = { x: 2, y: -3 };
    const t = createTop({ id: 'enemy', type: 'attack', pos });
    expect(t.pos).toEqual({ x: 2, y: -3 });
    pos.x = 99;
    expect(t.pos.x).toBe(2); // defensive copy
  });

  it('applies per-type modifiers (defense is heavier than attack)', () => {
    const atk = createTop({ id: 'player', type: 'attack' });
    const def = createTop({ id: 'enemy', type: 'defense' });
    expect(def.mass).toBeGreaterThan(atk.mass);
  });
});

describe('updateTopState', () => {
  function top(spin: number, state: Top['state'] = 'spinning'): Top {
    return createWith(spin, state);
  }

  it('stays spinning above the wobble threshold and returns null', () => {
    const t = top(TUNING.wobbleThreshold + 10);
    expect(updateTopState(t)).toBeNull();
    expect(t.state).toBe('spinning');
  });

  it('emits a wobble event on entering the wobble band', () => {
    const t = top(TUNING.wobbleThreshold - 1);
    const ev = updateTopState(t);
    expect(ev?.kind).toBe('wobble');
    expect(t.state).toBe('wobbling');
  });

  it('does not re-emit wobble while already wobbling', () => {
    const t = top(TUNING.wobbleThreshold - 1);
    updateTopState(t);
    expect(updateTopState(t)).toBeNull();
  });

  it('emits a ko event and goes dead at zero spin', () => {
    const t = top(0, 'wobbling');
    const ev = updateTopState(t);
    expect(ev?.kind).toBe('ko');
    expect(t.state).toBe('dead');
    expect(t.spin).toBe(0);
  });

  it('emits ko at negative spin and clamps spin to zero', () => {
    const t = top(-5);
    const ev = updateTopState(t);
    expect(ev?.kind).toBe('ko');
    expect(t.spin).toBe(0);
  });

  it('is a no-op once dead', () => {
    const t = top(0, 'dead');
    expect(updateTopState(t)).toBeNull();
    expect(t.state).toBe('dead');
  });
});

function createWith(spin: number, state: Top['state']): Top {
  const t = createTop({ id: 'player', type: 'balance' });
  t.spin = spin;
  t.state = state;
  return t;
}
