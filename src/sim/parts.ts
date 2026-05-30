// src/sim/parts.ts  (PURE — no Three.js imports)
// Three swappable body parts (Crest / Core / Tip) + a derived Spirit. Parts apply
// as DELTAS over a top's per-type base (createTop keeps TYPE_MODS, so a "stock"
// build leaves stats unchanged). Mirrors boons.ts: data + a pure apply function.
import type { Top, TopType } from './types';
import { applySynergies } from './synergies';

export type Slot = 'crest' | 'core' | 'tip';

// All multipliers default to 1 (neutral). `type` only meaningful on a crest.
export interface PartStats {
  type?: TopType;
  massMul?: number;
  maxSpinMul?: number;
  decayMul?: number;       // multiplies passive decay (→ top.partDecayMul)
  speedMul?: number;
  dashCdMul?: number;
  ringoutRiskMul?: number; // >1 = drifts to rim more
}

// Visual hints consumed by scene.ts (sim stays pure — this is just data).
export interface PartVisual {
  disc?: number;
  discH?: number;
  seg?: number;
  blades?: number;
  bladeKind?: 'spike' | 'block' | 'fin';
  bladeLen?: number;
  tip?: 'sharp' | 'ball' | 'point';
}

export interface Part {
  id: string;
  slot: Slot;
  name: string;
  rarity: 'common' | 'rare';
  stats: PartStats;
  visual: PartVisual;
}

export interface Build {
  crest: string;
  core: string;
  tip: string;
}

export interface SpiritDef {
  id: string;
  type: TopType;
  name: string;
  color: number;
  beast: 'phoenix' | 'turtle' | 'serpent' | 'tiger';
}

// One themed spirit per type (cosmetic + a small buff applied in triggerSpecial).
export const SPIRITS: Record<TopType, SpiritDef> = {
  attack: { id: 'blaze', type: 'attack', name: 'Blaze Phoenix', color: 0xff7a3c, beast: 'phoenix' },
  defense: { id: 'aegis', type: 'defense', name: 'Aegis Turtle', color: 0x4cd07a, beast: 'turtle' },
  stamina: { id: 'tide', type: 'stamina', name: 'Tide Serpent', color: 0x46c8ff, beast: 'serpent' },
  balance: { id: 'sovereign', type: 'balance', name: 'Sovereign Tiger', color: 0xe8edff, beast: 'tiger' },
};

// --- Part registry ----------------------------------------------------------
// CRESTS = the four type identities (stat-neutral; type drives TYPE_MODS base).
// Blades telegraph type: spikes=attack, blocks=defense, fins=stamina/balance.
// CORES = weight/stamina deltas. TIPS = movement/risk deltas.
// "stock" parts are all-neutral so a stock build == today's per-type balance.
export const PARTS: Record<string, Part> = {
  // Crests (one per type) — pure identity, neutral deltas. The crest carries the
  // DEFAULT visual for its type (disc/blades/seg + a default discH and tip); a
  // Core/Tip only OVERRIDES discH/tip when equipped, so a stock build keeps the
  // type's iconic look while staying stat-neutral.
  crest_attack: { id: 'crest_attack', slot: 'crest', name: 'Striker Crest', rarity: 'common',
    stats: { type: 'attack' }, visual: { blades: 4, bladeKind: 'spike', bladeLen: 0.3, disc: 0.5, seg: 6, discH: 0.18, tip: 'sharp' } },
  crest_defense: { id: 'crest_defense', slot: 'crest', name: 'Bulwark Crest', rarity: 'common',
    stats: { type: 'defense' }, visual: { blades: 8, bladeKind: 'block', bladeLen: 0.12, disc: 0.62, seg: 16, discH: 0.3, tip: 'ball' } },
  crest_stamina: { id: 'crest_stamina', slot: 'crest', name: 'Endure Crest', rarity: 'common',
    stats: { type: 'stamina' }, visual: { blades: 3, bladeKind: 'fin', bladeLen: 0.14, disc: 0.44, seg: 20, discH: 0.36, tip: 'point' } },
  crest_balance: { id: 'crest_balance', slot: 'crest', name: 'Even Crest', rarity: 'common',
    stats: { type: 'balance' }, visual: { blades: 6, bladeKind: 'fin', bladeLen: 0.18, disc: 0.52, seg: 9, discH: 0.24, tip: 'point' } },

  // Cores (mid) — weight & stamina. "stock" is neutral AND adds no visual
  // override (the crest's default discH shows through).
  core_stock: { id: 'core_stock', slot: 'core', name: 'Standard Core', rarity: 'common',
    stats: {}, visual: {} },
  core_heavy: { id: 'core_heavy', slot: 'core', name: 'Heavy Core', rarity: 'common',
    stats: { massMul: 1.25, maxSpinMul: 1.05, speedMul: 0.92 }, visual: { discH: 0.36, seg: 18 } },
  core_vortex: { id: 'core_vortex', slot: 'core', name: 'Vortex Core', rarity: 'rare',
    stats: { maxSpinMul: 1.2, decayMul: 0.85, massMul: 0.92 }, visual: { discH: 0.28, seg: 24 } },

  // Tips (bottom) — movement & ring-out risk. "stock" is neutral AND adds no
  // visual override (the crest's default tip shape shows through).
  tip_stock: { id: 'tip_stock', slot: 'tip', name: 'Standard Tip', rarity: 'common',
    stats: {}, visual: {} },
  tip_flat: { id: 'tip_flat', slot: 'tip', name: 'Flat Tip', rarity: 'common',
    stats: { speedMul: 1.18, dashCdMul: 0.85, ringoutRiskMul: 1.35, decayMul: 1.15 }, visual: { tip: 'sharp' } },
  tip_ball: { id: 'tip_ball', slot: 'tip', name: 'Ball Tip', rarity: 'common',
    stats: { speedMul: 0.9, ringoutRiskMul: 0.7, decayMul: 0.9 }, visual: { tip: 'ball' } },
};

// Default all-neutral build per type: type's crest + stock core + stock tip.
export function stockBuild(type: TopType): Build {
  return { crest: `crest_${type}`, core: 'core_stock', tip: 'tip_stock' };
}
export const STOCK_BUILD: Build = stockBuild('balance');

export function getPart(id: string): Part | undefined {
  return PARTS[id];
}

export function spiritForType(type: TopType): SpiritDef {
  return SPIRITS[type];
}

// Apply a build's stat DELTAS over a top that already has its per-type base
// (from createTop). Multiplicative; missing fields are neutral. The crest's
// `type` is informational here — the Top's type is already set by createTop.
export function applyParts(top: Top, build: Build): void {
  const parts = [PARTS[build.crest], PARTS[build.core], PARTS[build.tip]];
  for (const p of parts) {
    if (!p) continue;
    const s = p.stats;
    if (s.massMul) top.mass *= s.massMul;
    if (s.maxSpinMul) top.maxSpin *= s.maxSpinMul;
    if (s.decayMul) top.partDecayMul *= s.decayMul;
    if (s.speedMul) top.speedMul *= s.speedMul;
    if (s.dashCdMul) top.dashCdMul *= s.dashCdMul;
    if (s.ringoutRiskMul) top.ringoutRisk *= s.ringoutRiskMul;
  }
  // Part-combination synergies (deltas on the same fields) — applied AFTER the
  // per-part deltas but BEFORE the spin pin, so a synergy maxSpin bonus refills.
  applySynergies(top, build);
  // Keep spin pinned to (possibly changed) maxSpin so the top starts full;
  // launch later scales it down by the launch fraction.
  top.spin = top.maxSpin;
}
