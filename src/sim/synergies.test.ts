import { describe, it, expect } from 'vitest';
import { createTop } from './top';
import { applyParts, stockBuild } from './parts';
import { activeSynergies, applySynergies, SYNERGIES } from './synergies';

describe('synergy gating', () => {
  it('a stock build activates ZERO synergies (regression guard)', () => {
    for (const t of ['attack', 'defense', 'stamina', 'balance'] as const) {
      expect(activeSynergies(stockBuild(t))).toHaveLength(0);
    }
  });

  it('a synergy fires only when ALL its required parts are equipped', () => {
    // Flywheel = core_heavy + tip_ball
    expect(activeSynergies({ crest: 'crest_balance', core: 'core_heavy', tip: 'tip_stock' })
      .some((s) => s.id === 'syn_flywheel')).toBe(false);
    expect(activeSynergies({ crest: 'crest_balance', core: 'core_heavy', tip: 'tip_ball' })
      .some((s) => s.id === 'syn_flywheel')).toBe(true);
  });

  it('every synergy requires at least two non-stock parts', () => {
    for (const s of SYNERGIES) {
      expect(s.requires.length).toBeGreaterThanOrEqual(2);
      expect(s.requires).not.toContain('core_stock');
      expect(s.requires).not.toContain('tip_stock');
    }
  });
});

describe('applySynergies math', () => {
  it('Flywheel adds +10% maxSpin and the spin refills to the new max', () => {
    const base = createTop({ id: 'player', type: 'balance' });
    const built = createTop({ id: 'player', type: 'balance' });
    // heavy core alone: +5% maxSpin (core_heavy) — capture it, then add tip_ball for the synergy
    applyParts(built, { crest: 'crest_balance', core: 'core_heavy', tip: 'tip_ball' });
    // core_heavy maxSpinMul 1.05 * flywheel 1.10
    expect(built.maxSpin).toBeCloseTo(base.maxSpin * 1.05 * 1.1, 4);
    expect(built.spin).toBe(built.maxSpin); // refilled AFTER synergy
  });

  it('Fortress lowers ring-out risk via applyParts end-to-end', () => {
    const t = createTop({ id: 'player', type: 'defense' });
    applyParts(t, { crest: 'crest_defense', core: 'core_stock', tip: 'tip_ball' });
    // tip_ball ringoutRiskMul 0.7 * fortress 0.85
    expect(t.ringoutRisk).toBeCloseTo(0.7 * 0.85, 5);
  });

  it('a stock build through applyParts is unchanged by synergies', () => {
    const base = createTop({ id: 'player', type: 'attack' });
    const built = createTop({ id: 'player', type: 'attack' });
    applyParts(built, stockBuild('attack'));
    expect(built.maxSpin).toBeCloseTo(base.maxSpin, 9);
    expect(built.ringoutRisk).toBeCloseTo(1, 9);
    expect(built.partDecayMul).toBeCloseTo(1, 9);
  });
});
