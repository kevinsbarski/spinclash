import { describe, it, expect } from 'vitest';
import { TUNING, type TopType } from './types';
import { createTop } from './top';
import { applyParts, stockBuild, PARTS, SPIRITS, spiritForType } from './parts';

const TYPES: TopType[] = ['attack', 'defense', 'stamina', 'balance'];

describe('stock build is balance-neutral', () => {
  it('a stock build leaves every per-type stat exactly as createTop produced it', () => {
    for (const type of TYPES) {
      const base = createTop({ id: 'player', type });
      const built = createTop({ id: 'player', type });
      applyParts(built, stockBuild(type));
      expect(built.mass).toBeCloseTo(base.mass, 9);
      expect(built.maxSpin).toBeCloseTo(base.maxSpin, 9);
      expect(built.partDecayMul).toBeCloseTo(1, 9);
      expect(built.speedMul).toBeCloseTo(1, 9);
      expect(built.dashCdMul).toBeCloseTo(1, 9);
      expect(built.ringoutRisk).toBeCloseTo(1, 9);
    }
  });
});

describe('part deltas multiply over the base', () => {
  it('heavy core increases mass and maxSpin, lowers speed', () => {
    const t = createTop({ id: 'player', type: 'balance' });
    const baseMass = t.mass;
    const baseMax = t.maxSpin;
    applyParts(t, { crest: 'crest_balance', core: 'core_heavy', tip: 'tip_stock' });
    expect(t.mass).toBeCloseTo(baseMass * 1.25, 6);
    expect(t.maxSpin).toBeCloseTo(baseMax * 1.05, 6);
    expect(t.speedMul).toBeCloseTo(0.92, 6);
    expect(t.spin).toBe(t.maxSpin); // refilled
  });

  it('flat tip raises speed + ring-out risk but adds decay', () => {
    // crest_stamina is in NO synergy, so this isolates the tip's pure deltas
    // (crest_attack + tip_flat would trigger the Assassin synergy → +8% speed).
    const t = createTop({ id: 'player', type: 'stamina' });
    applyParts(t, { crest: 'crest_stamina', core: 'core_stock', tip: 'tip_flat' });
    expect(t.speedMul).toBeCloseTo(1.18, 6);
    expect(t.ringoutRisk).toBeCloseTo(1.35, 6);
    expect(t.partDecayMul).toBeCloseTo(1.15, 6);
    expect(t.dashCdMul).toBeCloseTo(0.85, 6);
  });

  it('ball tip lowers ring-out risk (safer) and decay', () => {
    const t = createTop({ id: 'player', type: 'stamina' });
    applyParts(t, { crest: 'crest_stamina', core: 'core_stock', tip: 'tip_ball' });
    expect(t.ringoutRisk).toBeLessThan(1);
    expect(t.partDecayMul).toBeLessThan(1);
  });

  it('deltas compound across two non-neutral parts', () => {
    // core_heavy + tip_flat form NO synergy (and crest_stamina is in none), so
    // this isolates pure compounding: speed = heavy 0.92 * flat 1.18.
    const t = createTop({ id: 'player', type: 'stamina' });
    applyParts(t, { crest: 'crest_stamina', core: 'core_heavy', tip: 'tip_flat' });
    expect(t.speedMul).toBeCloseTo(0.92 * 1.18, 6);
  });
});

describe('crest sets the type identity', () => {
  it('every crest names a valid type and stock build wires crest_<type>', () => {
    for (const type of TYPES) {
      const b = stockBuild(type);
      expect(b.crest).toBe(`crest_${type}`);
      expect(PARTS[b.crest].stats.type).toBe(type);
    }
  });
});

describe('spirits', () => {
  it('there is exactly one themed spirit per type', () => {
    for (const type of TYPES) {
      const s = spiritForType(type);
      expect(s.type).toBe(type);
      expect(SPIRITS[type]).toBe(s);
      expect(typeof s.color).toBe('number');
    }
  });
});

describe('part registry integrity', () => {
  it('each part id matches its key and slot is valid', () => {
    for (const [id, part] of Object.entries(PARTS)) {
      expect(part.id).toBe(id);
      expect(['crest', 'core', 'tip']).toContain(part.slot);
    }
  });

  it('maxSpin base is TUNING.maxSpin scaled by type (sanity on createTop base)', () => {
    const bal = createTop({ id: 'player', type: 'balance' });
    expect(bal.maxSpin).toBeCloseTo(TUNING.maxSpin, 6);
  });
});
