// src/sim/boons.ts  (PURE — no Three.js imports)
// Roguelike boon pool + a Loadout accumulator. Boons mutate a Loadout; the run
// applies the Loadout onto the player's Top each fight (so picks persist).
import type { Top } from './types';

export type BoonId =
  | 'attack_up'
  | 'defense_up'
  | 'stamina_up'
  | 'swift'
  | 'glass_cannon'
  | 'bulwark'
  | 'lifesteal'
  | 'quickdash'
  | 'heavy_hitter';

export type BoonKind = 'stat' | 'tradeoff' | 'effect';

export interface Boon {
  id: BoonId;
  name: string;
  desc: string;
  kind: BoonKind;
  apply(l: Loadout): void;
}

// Accumulated multipliers/bonuses from all boons picked this run. Neutral start.
export interface Loadout {
  dealMul: number;
  takeMul: number;
  speedMul: number;
  maxSpinMul: number;
  lifesteal: number;
  dashCdMul: number;
}

export function createLoadout(): Loadout {
  return { dealMul: 1, takeMul: 1, speedMul: 1, maxSpinMul: 1, lifesteal: 0, dashCdMul: 1 };
}

export const BOONS: Record<BoonId, Boon> = {
  attack_up: {
    id: 'attack_up', name: 'Sharpen', kind: 'stat',
    desc: '+15% damage dealt',
    apply: (l) => { l.dealMul *= 1.15; },
  },
  defense_up: {
    id: 'defense_up', name: 'Harden', kind: 'stat',
    desc: '-12% damage taken',
    apply: (l) => { l.takeMul *= 0.88; },
  },
  stamina_up: {
    id: 'stamina_up', name: 'Endure', kind: 'stat',
    desc: '+12% max spin',
    apply: (l) => { l.maxSpinMul *= 1.12; },
  },
  swift: {
    id: 'swift', name: 'Swift', kind: 'stat',
    desc: '+12% move speed',
    apply: (l) => { l.speedMul *= 1.12; },
  },
  glass_cannon: {
    id: 'glass_cannon', name: 'Glass Cannon', kind: 'tradeoff',
    desc: '+30% damage dealt, but +20% damage taken',
    apply: (l) => { l.dealMul *= 1.3; l.takeMul *= 1.2; },
  },
  bulwark: {
    id: 'bulwark', name: 'Bulwark', kind: 'tradeoff',
    desc: '-25% damage taken, but -12% move speed',
    apply: (l) => { l.takeMul *= 0.75; l.speedMul *= 0.88; },
  },
  heavy_hitter: {
    id: 'heavy_hitter', name: 'Heavy Hitter', kind: 'tradeoff',
    desc: '+22% damage dealt, but -10% max spin',
    apply: (l) => { l.dealMul *= 1.22; l.maxSpinMul *= 0.9; },
  },
  lifesteal: {
    id: 'lifesteal', name: 'Siphon', kind: 'effect',
    desc: 'Recover 25% of the spin you drain',
    apply: (l) => { l.lifesteal = Math.min(0.8, l.lifesteal + 0.25); },
  },
  quickdash: {
    id: 'quickdash', name: 'Quick Dash', kind: 'effect',
    desc: '-25% dash cooldown',
    apply: (l) => { l.dashCdMul *= 0.75; },
  },
};

const ALL_IDS = Object.keys(BOONS) as BoonId[];

// Deterministic small PRNG so boon rolls are testable (mulberry32).
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Offer 3 distinct boons. `exclude` lets the run drop already-maxed picks if needed.
export function rollBoons(rng: () => number, count = 3, exclude: BoonId[] = []): Boon[] {
  const pool = ALL_IDS.filter((id) => !exclude.includes(id));
  const picked: BoonId[] = [];
  while (picked.length < count && pool.length > 0) {
    const i = Math.floor(rng() * pool.length);
    picked.push(pool.splice(i, 1)[0]);
  }
  return picked.map((id) => BOONS[id]);
}

// Apply the accumulated loadout onto a freshly-created Top (mutates it).
export function applyLoadout(top: Top, l: Loadout): void {
  top.dealMul = l.dealMul;
  top.takeMul = l.takeMul;
  top.speedMul = l.speedMul;
  top.lifesteal = l.lifesteal;
  top.dashCdMul = l.dashCdMul;
  top.maxSpin *= l.maxSpinMul;
  top.spin = top.maxSpin; // start the new fight at full (launch then scales it)
}
