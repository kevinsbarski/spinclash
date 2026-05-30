// src/sim/synergies.ts  (PURE — no Three.js imports)
// Part-combination bonuses: equip the right TWO parts and gain a small extra.
// Every rule requires 2 NON-stock parts, so a stock build triggers none — this
// preserves the "stock build == TYPE_MODS" regression guard in parts.test.ts.
// Bonuses use the same PartStats shape + multiplicative logic as applyParts.
import type { Top } from './types';
import type { Build, PartStats } from './parts';

export interface Synergy {
  id: string;
  name: string;
  requires: string[]; // part ids that must ALL be present in the build
  bonus: PartStats;
  desc: string;
}

export const SYNERGIES: Synergy[] = [
  {
    id: 'syn_flywheel',
    name: 'Flywheel',
    requires: ['core_heavy', 'tip_ball'],
    bonus: { maxSpinMul: 1.1 },
    desc: 'Heavy Core + Ball Tip: +10% stamina',
  },
  {
    id: 'syn_juggernaut',
    name: 'Juggernaut',
    requires: ['core_heavy', 'crest_defense'],
    bonus: { massMul: 1.1 },
    desc: 'Heavy Core + Bulwark Crest: +10% weight',
  },
  {
    id: 'syn_assassin',
    name: 'Assassin',
    requires: ['tip_flat', 'crest_attack'],
    bonus: { speedMul: 1.08 },
    desc: 'Flat Tip + Striker Crest: +8% speed',
  },
  {
    id: 'syn_perpetual',
    name: 'Perpetual',
    requires: ['core_vortex', 'tip_ball'],
    bonus: { decayMul: 0.88 },
    desc: 'Vortex Core + Ball Tip: -12% drain',
  },
  {
    id: 'syn_glasscannon',
    name: 'Glass Cannon',
    requires: ['tip_flat', 'core_vortex'],
    bonus: { speedMul: 1.06, decayMul: 1.05 },
    desc: 'Flat Tip + Vortex Core: +6% speed, +5% drain',
  },
  {
    id: 'syn_fortress',
    name: 'Fortress',
    requires: ['crest_defense', 'tip_ball'],
    bonus: { ringoutRiskMul: 0.85 },
    desc: 'Bulwark Crest + Ball Tip: -15% ring-out risk',
  },
];

// Pure: which synergies are active for a build (ALL required ids present).
export function activeSynergies(build: Build): Synergy[] {
  const ids: string[] = [build.crest, build.core, build.tip];
  return SYNERGIES.filter((s) => s.requires.every((id) => ids.includes(id)));
}

// Apply active synergy bonuses onto a top (same multiplicative logic as applyParts).
export function applySynergies(top: Top, build: Build): void {
  for (const s of activeSynergies(build)) {
    const b = s.bonus;
    if (b.massMul) top.mass *= b.massMul;
    if (b.maxSpinMul) top.maxSpin *= b.maxSpinMul;
    if (b.decayMul) top.partDecayMul *= b.decayMul;
    if (b.speedMul) top.speedMul *= b.speedMul;
    if (b.dashCdMul) top.dashCdMul *= b.dashCdMul;
    if (b.ringoutRiskMul) top.ringoutRisk *= b.ringoutRiskMul;
  }
}
