// src/sim/top.ts  (PURE — no Three.js imports)
import { TUNING, type SimEvent, type Top, type TopType } from './types';

export interface TopInit {
  id: Top['id'];
  type: TopType;
  pos?: Top['pos'];
}

// Per-type modifiers (soft, balance is the neutral baseline).
//  ATTACK : lighter + faster spin loss but hits harder.
//  DEFENSE: heavier + tanky, drains at a normal rate.
//  STAMINA: normal weight, biggest tank, drains the slowest (outlasts).
const TYPE_MODS: Record<TopType, { mass: number; maxSpin: number; decay: number }> = {
  attack: { mass: 0.85, maxSpin: 0.9, decay: 1.3 },
  defense: { mass: 1.25, maxSpin: 1.1, decay: 1.0 },
  stamina: { mass: 1.0, maxSpin: 1.15, decay: 0.65 },
  balance: { mass: 1.0, maxSpin: 1.0, decay: 1.0 },
};

// Passive spin-decay multiplier per type (stamina lasts longest). Used by match.
export function passiveDecayMul(type: TopType): number {
  return TYPE_MODS[type].decay;
}

export function createTop(init: TopInit): Top {
  const mods = TYPE_MODS[init.type];
  const maxSpin = TUNING.maxSpin * mods.maxSpin;
  return {
    id: init.id,
    type: init.type,
    pos: init.pos ? { x: init.pos.x, y: init.pos.y } : { x: 0, y: 0 },
    vel: { x: 0, y: 0 },
    spin: maxSpin,
    maxSpin,
    radius: TUNING.topRadius,
    mass: TUNING.baseMass * mods.mass,
    state: 'spinning',
    dashCooldown: 0,
    shielding: false,
    angle: 0,
    specialCharge: 0,
    dealMul: 1,
    takeMul: 1,
    speedMul: 1,
    lifesteal: 0,
    dashCdMul: 1,
    ringoutRisk: 1,
    partDecayMul: 1,
    contactTimer: 0,
  };
}

// Transition spinning -> wobbling -> dead based on spin thresholds.
// Returns a 'wobble' or 'ko' event ONLY on the frame the transition happens, else null.
// Idempotent: calling again in the same (already-transitioned) state returns null.
export function updateTopState(top: Top): SimEvent | null {
  if (top.state === 'dead') return null;

  if (top.spin <= 0) {
    top.spin = 0;
    top.state = 'dead';
    return { kind: 'ko', who: top.id };
  }

  if (top.spin <= TUNING.wobbleThreshold) {
    if (top.state !== 'wobbling') {
      top.state = 'wobbling';
      return { kind: 'wobble', who: top.id };
    }
    return null;
  }

  // spin above threshold -> healthy
  top.state = 'spinning';
  return null;
}
