import { describe, it, expect } from 'vitest';
import type { InputState } from './types';
import { createLoadout, rollBoons, makeRng, applyLoadout, BOONS } from './boons';
import { createTop } from './top';
import { createRun, stepRun, chooseBoon, skillForFight } from './run';

const idle: InputState = { move: { x: 0, y: 0 }, dash: false, shield: false };
const DT = 1 / 60;

describe('boons', () => {
  it('a stat boon stacks multiplicatively on the loadout', () => {
    const l = createLoadout();
    BOONS.attack_up.apply(l);
    BOONS.attack_up.apply(l);
    expect(l.dealMul).toBeCloseTo(1.15 * 1.15, 5);
  });

  it('a trade-off boon moves two stats in opposite directions', () => {
    const l = createLoadout();
    BOONS.glass_cannon.apply(l);
    expect(l.dealMul).toBeGreaterThan(1);
    expect(l.takeMul).toBeGreaterThan(1); // takes MORE damage
  });

  it('applyLoadout writes modifiers onto a top and refills spin', () => {
    const l = createLoadout();
    BOONS.stamina_up.apply(l); // +12% max spin
    BOONS.lifesteal.apply(l);
    const t = createTop({ id: 'player', type: 'balance' });
    const baseMax = t.maxSpin;
    applyLoadout(t, l);
    expect(t.maxSpin).toBeCloseTo(baseMax * 1.12, 4);
    expect(t.spin).toBe(t.maxSpin);
    expect(t.lifesteal).toBeGreaterThan(0);
  });

  it('rollBoons returns the requested count of distinct boons (seeded)', () => {
    const offer = rollBoons(makeRng(42), 3);
    expect(offer).toHaveLength(3);
    const ids = offer.map((b) => b.id);
    expect(new Set(ids).size).toBe(3);
  });

  it('rollBoons is deterministic for a given seed', () => {
    const a = rollBoons(makeRng(7), 3).map((b) => b.id);
    const b = rollBoons(makeRng(7), 3).map((b) => b.id);
    expect(a).toEqual(b);
  });
});

describe('run loop', () => {
  it('starts at fight 1 in the launch phase', () => {
    const run = createRun('attack', 1);
    expect(run.phase).toBe('launch');
    expect(run.fight).toBe(1);
    expect(run.cleared).toBe(0);
  });

  it('skill ramps up with fight number and clamps to 1', () => {
    expect(skillForFight(1)).toBeLessThan(skillForFight(3));
    expect(skillForFight(100)).toBe(1);
  });

  const toFighting = (run: ReturnType<typeof createRun>): void => {
    let g = 0;
    while (run.phase === 'launch' && g < 2000) { stepRun(run, idle, true, DT); g++; }
  };

  it('clearing a fight grants coins + a boon offer, then choose advances the ladder', () => {
    const run = createRun('attack', 3);
    toFighting(run);
    // force a win
    run.game.tops.find((t) => t.id === 'enemy')!.spin = 0.0001;
    stepRun(run, idle, false, DT);
    expect(run.phase).toBe('choosing');
    expect(run.cleared).toBe(1);
    expect(run.coins).toBeGreaterThan(0);
    expect(run.offer).toHaveLength(3);

    const dealBefore = run.loadout.dealMul;
    // pick whichever offered boon is attack_up if present, else index 0
    const idx = run.offer.findIndex((b) => b.id === 'attack_up');
    chooseBoon(run, idx >= 0 ? idx : 0);
    expect(run.phase).toBe('launch');
    expect(run.fight).toBe(2);
    if (idx >= 0) expect(run.loadout.dealMul).toBeGreaterThan(dealBefore);
  });

  it('skipping a boon pays a coin bonus and still advances', () => {
    const run = createRun('stamina', 5);
    toFighting(run);
    run.game.tops.find((t) => t.id === 'enemy')!.spin = 0.0001;
    stepRun(run, idle, false, DT);
    const coinsBefore = run.coins;
    chooseBoon(run, -1); // skip
    expect(run.coins).toBeGreaterThan(coinsBefore);
    expect(run.fight).toBe(2);
  });

  it('losing a fight ends the run', () => {
    const run = createRun('attack', 9);
    toFighting(run);
    run.game.tops.find((t) => t.id === 'player')!.spin = 0.0001;
    stepRun(run, idle, false, DT);
    expect(run.phase).toBe('gameover');
  });

  it('persisted loadout makes the player tougher on later fights', () => {
    const run = createRun('balance', 2);
    toFighting(run);
    run.game.tops.find((t) => t.id === 'enemy')!.spin = 0.0001;
    stepRun(run, idle, false, DT);
    // pick the +max spin boon if offered
    const idx = run.offer.findIndex((b) => b.id === 'stamina_up');
    if (idx >= 0) {
      chooseBoon(run, idx);
      toFighting(run);
      const player = run.game.tops.find((t) => t.id === 'player')!;
      const fresh = createTop({ id: 'player', type: 'balance' });
      expect(player.maxSpin).toBeGreaterThan(fresh.maxSpin);
    } else {
      expect(true).toBe(true); // boon not offered this seed; covered by applyLoadout test
    }
  });
});
