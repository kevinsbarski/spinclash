import { describe, it, expect } from 'vitest';
import type { TopType } from './types';
import { createInitialState, triggerSpecial } from './match';

// Helper: a fresh fight with the player set to `type`, opponent far away unless
// `oppX` is given (far = out of shock range so only the self-buff fires).
function setup(type: TopType, oppX = 99) {
  const s = createInitialState(type, 'balance');
  const self = s.tops.find((t) => t.id === 'player')!;
  const opp = s.tops.find((t) => t.id === 'enemy')!;
  self.pos = { x: 0, y: 0 };
  opp.pos = { x: oppX, y: 0 };
  opp.vel = { x: 0, y: 0 };
  return { self, opp };
}

describe('special event carries charge', () => {
  it('captures the charge passed in (before the caller zeroes it)', () => {
    const { self, opp } = setup('attack');
    self.specialCharge = 1;
    const ev = triggerSpecial(self, opp, 0.8);
    const sp = ev.find((e) => e.kind === 'special') as { kind: 'special'; charge: number };
    expect(sp.charge).toBeCloseTo(0.8, 6);
  });

  it('defaults charge to the top.specialCharge when omitted', () => {
    const { self, opp } = setup('stamina');
    self.specialCharge = 0.5;
    const ev = triggerSpecial(self, opp);
    const sp = ev.find((e) => e.kind === 'special') as { kind: 'special'; charge: number };
    expect(sp.charge).toBeCloseTo(0.5, 6);
  });
});

describe('themed spirit buffs', () => {
  it('stamina heals most, then defense, then balance; attack heals none', () => {
    const healed = (type: TopType) => {
      const { self, opp } = setup(type);
      self.spin = self.maxSpin * 0.5;
      const before = self.spin;
      triggerSpecial(self, opp);
      return self.spin - before;
    };
    const st = healed('stamina');
    const df = healed('defense');
    const ba = healed('balance');
    const at = healed('attack');
    expect(st).toBeGreaterThan(df);
    expect(df).toBeGreaterThan(ba);
    expect(ba).toBeGreaterThan(0);
    expect(at).toBe(0);
  });

  it('the stamina heal never overfills past maxSpin', () => {
    const { self, opp } = setup('stamina');
    self.spin = self.maxSpin; // already full
    triggerSpecial(self, opp);
    expect(self.spin).toBeLessThanOrEqual(self.maxSpin + 1e-9);
  });

  it('attack spirit imparts more knockback than a non-attack on the same target', () => {
    const knockback = (type: TopType) => {
      const { self, opp } = setup(type, 1); // in shock range
      triggerSpecial(self, opp);
      return Math.hypot(opp.vel.x, opp.vel.y);
    };
    expect(knockback('attack')).toBeGreaterThan(knockback('stamina'));
  });
});
