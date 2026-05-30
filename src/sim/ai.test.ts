import { describe, it, expect } from 'vitest';
import { TUNING, type Top } from './types';
import { createTop } from './top';
import { computeAiInput } from './ai';

function topAt(id: Top['id'], x: number, y: number, over: Partial<Top> = {}): Top {
  const t = createTop({ id, type: id === 'enemy' ? 'attack' : 'balance', pos: { x, y } });
  return { ...t, ...over, pos: { x, y } };
}

const len = (v: { x: number; y: number }) => Math.hypot(v.x, v.y);

describe('computeAiInput', () => {
  it('returns a normalized (len 0..1) move vector', () => {
    const self = topAt('enemy', 3, 1);
    const opp = topAt('player', -2, -1);
    const input = computeAiInput(self, opp, TUNING.arenaRadius);
    expect(len(input.move)).toBeLessThanOrEqual(1 + 1e-6);
    expect(typeof input.dash).toBe('boolean');
    expect(typeof input.shield).toBe('boolean');
  });

  it('seeks the opponent (move points roughly toward them)', () => {
    const self = topAt('enemy', 0, 0);
    const opp = topAt('player', 3, 0); // opponent is to the +x side
    const input = computeAiInput(self, opp, TUNING.arenaRadius);
    expect(input.move.x).toBeGreaterThan(0); // moving toward +x
  });

  it('dashes when close, off cooldown, and with spin to spare', () => {
    const self = topAt('enemy', 0, 0, { dashCooldown: 0, spin: 100 });
    const opp = topAt('player', 1.5, 0);
    const input = computeAiInput(self, opp, TUNING.arenaRadius);
    expect(input.dash).toBe(true);
  });

  it('does not dash while on cooldown', () => {
    const self = topAt('enemy', 0, 0, { dashCooldown: 1.0, spin: 100 });
    const opp = topAt('player', 1.5, 0);
    const input = computeAiInput(self, opp, TUNING.arenaRadius);
    expect(input.dash).toBe(false);
  });

  it('does not dash from far away', () => {
    const self = topAt('enemy', 0, 0, { dashCooldown: 0, spin: 100 });
    const opp = topAt('player', 5, 0);
    const input = computeAiInput(self, opp, TUNING.arenaRadius);
    expect(input.dash).toBe(false);
  });

  it('retreats toward center when wobbling', () => {
    const self = topAt('enemy', 4, 0, { state: 'wobbling', spin: 5 });
    const opp = topAt('player', 5, 0);
    const input = computeAiInput(self, opp, TUNING.arenaRadius);
    // self is at +x; retreat should push toward center (-x)
    expect(input.move.x).toBeLessThan(0);
    expect(input.dash).toBe(false);
  });

  it('produces no input when either top is dead', () => {
    const self = topAt('enemy', 0, 0, { state: 'dead' });
    const opp = topAt('player', 1, 0);
    const input = computeAiInput(self, opp, TUNING.arenaRadius);
    expect(input).toEqual({ move: { x: 0, y: 0 }, dash: false, shield: false, special: false });
  });

  it('avoids self-ring-out: biases inward when near the rim', () => {
    const self = topAt('enemy', TUNING.arenaRadius * 0.95, 0, { spin: 100, dashCooldown: 0 });
    const opp = topAt('player', TUNING.arenaRadius + 2, 0); // baiting the AI off the edge
    const input = computeAiInput(self, opp, TUNING.arenaRadius);
    // should NOT be charging straight out toward +x; net move biased toward center
    expect(input.move.x).toBeLessThan(0.5);
  });
});
