// src/sim/physics.ts  (PURE — no Three.js imports)
import { TUNING, type InputState, type SimEvent, type Top, type TopType } from './types';

// --- small vec helpers (kept local & pure) ---
function len(v: { x: number; y: number }): number {
  return Math.hypot(v.x, v.y);
}

// Attacker -> defender spin-drain multiplier (soft triangle, ~1.35x edge):
//   ATTACK > STAMINA > DEFENSE > ATTACK ;  BALANCE is neutral both ways.
const STRONG = 1.35;
const WEAK = 0.78;
const TYPE_MATRIX: Record<TopType, Record<TopType, number>> = {
  attack: { attack: 1.0, defense: WEAK, stamina: STRONG, balance: 1.0 },
  defense: { attack: STRONG, defense: 1.0, stamina: WEAK, balance: 1.0 },
  stamina: { attack: WEAK, defense: STRONG, stamina: 1.0, balance: 1.0 },
  balance: { attack: 1.0, defense: 1.0, stamina: 1.0, balance: 1.0 },
};

export function typeMultiplier(attacker: TopType, defender: TopType): number {
  return TYPE_MATRIX[attacker][defender];
}

// Movement: ease velocity toward target = moveDir * maxSpeed, apply friction when
// idle, then integrate position. Dash is an active impulse handled in match (vel is
// set directly) but the cooldown ticks down here so physics stays the single
// integrator of time for a top's kinematics.
export function integrateMovement(top: Top, input: InputState, dt: number): void {
  if (top.state === 'dead') {
    // dead tops still slide & decay (for ringout visuals) but take no input.
    top.pos.x += top.vel.x * dt;
    top.pos.y += top.vel.y * dt;
    return;
  }

  // Wobbling tops have reduced control authority.
  const control = top.state === 'wobbling' ? 0.5 : 1.0;

  const maxSpeed = TUNING.maxSpeed * top.speedMul;
  const moveLen = len(input.move);
  if (moveLen > 1e-6) {
    const targetX = input.move.x * maxSpeed;
    const targetY = input.move.y * maxSpeed;
    const ease = Math.min(TUNING.accel * dt, 1) * control;
    top.vel.x += (targetX - top.vel.x) * ease;
    top.vel.y += (targetY - top.vel.y) * ease;
  } else {
    // no input -> exponential-ish friction decay
    const decay = Math.max(0, 1 - TUNING.friction * dt);
    top.vel.x *= decay;
    top.vel.y *= decay;
  }

  // Clamp to maxSpeed (covers diagonals already, since input is pre-normalized,
  // but guards against numeric drift / external impulses settling).
  const speed = len(top.vel);
  if (speed > maxSpeed && top.dashCooldown <= 0) {
    // Only clamp when not actively dashing (dash speed is intentionally higher);
    // dashCooldown>0 means a dash impulse is in flight this window.
    const s = maxSpeed / speed;
    top.vel.x *= s;
    top.vel.y *= s;
  }

  top.pos.x += top.vel.x * dt;
  top.pos.y += top.vel.y * dt;

  if (top.dashCooldown > 0) top.dashCooldown = Math.max(0, top.dashCooldown - dt);
}

// Bowl: pull toward center, stronger near the rim (accel ∝ distance). Then test
// ring-out: |pos| > arenaRadius => 'ringout' event. Bowl is applied as a velocity
// nudge; this is intentionally called once per tick after movement integration.
export function applyBowlAndRingout(top: Top, arenaRadius: number, dt = 1 / 60): SimEvent | null {
  const dist = len(top.pos);
  if (dist > 1e-6) {
    // ringoutRisk weakens the centering pull (Tip part: flat/fast tips drift to the rim).
    const pull = (TUNING.bowlPull / Math.max(0.01, top.ringoutRisk)) * dist * dt;
    top.vel.x -= (top.pos.x / dist) * pull;
    top.vel.y -= (top.pos.y / dist) * pull;
  }

  if (dist > arenaRadius && top.state !== 'dead') {
    return { kind: 'ringout', who: top.id };
  }
  return null;
}

// Collision: two channels.
//  (1) knockback — elastic-ish impulse along the contact normal (conserves momentum).
//  (2) spin drain — defender (the one being pushed away) loses spin scaled by the
//      impact closing speed, the type matrix, and a shield reduction.
// Returns an 'impact' event (strength = closing speed) or null when not overlapping
// / separating.
export function resolveCollision(a: Top, b: Top): SimEvent | null {
  if (a.state === 'dead' || b.state === 'dead') return null;

  const dx = b.pos.x - a.pos.x;
  const dy = b.pos.y - a.pos.y;
  const dist = Math.hypot(dx, dy);
  const minDist = a.radius + b.radius;
  if (dist >= minDist || dist <= 1e-6) return null;

  // contact normal points from A to B
  const nx = dx / dist;
  const ny = dy / dist;

  // closing velocity along normal (relative vel of B w.r.t. A)
  const rvx = b.vel.x - a.vel.x;
  const rvy = b.vel.y - a.vel.y;
  const vAN = rvx * nx + rvy * ny;

  // positional correction so they never tunnel/stick (split by inverse mass)
  const invA = 1 / a.mass;
  const invB = 1 / b.mass;
  const penetration = minDist - dist;
  const corr = (penetration / (invA + invB)) * TUNING.knockbackScale;
  a.pos.x -= nx * corr * invA;
  a.pos.y -= ny * corr * invA;
  b.pos.x += nx * corr * invB;
  b.pos.y += ny * corr * invB;

  // separating already -> no impulse / no drain, but they were overlapping so we
  // still corrected position above.
  if (vAN > 0) return null;

  // shield reduces the knockback the shielder receives -> use per-top knockback mult
  const e = TUNING.restitution; // bounciness (live-tunable)
  let j = (-(1 + e) * vAN) / (invA + invB);
  j *= TUNING.knockbackScale;

  const aKb = a.shielding ? TUNING.shieldKnockbackMul : 1;
  const bKb = b.shielding ? TUNING.shieldKnockbackMul : 1;

  a.vel.x -= j * nx * invA * aKb;
  a.vel.y -= j * ny * invA * aKb;
  b.vel.x += j * nx * invB * bKb;
  b.vel.y += j * ny * invB * bKb;

  // --- spin drain channel ---
  const impact = Math.abs(vAN);
  // Each top damages the OTHER (attacker -> defender). The defender's loss scales
  // by typeMatrix[attacker][defender] and is reduced if the defender shields.
  const bLoss = applyDrain(a, b, impact); // a attacks b
  const aLoss = applyDrain(b, a, impact); // b attacks a
  // The "defender" for feedback = the top that lost the most spin (got hit harder),
  // so juice flashes only the struck top, not both.
  const defender: Top['id'] = bLoss >= aLoss ? b.id : a.id;

  // Contact point sits on the line between the two tops (A's surface toward B).
  const at: { x: number; y: number } = {
    x: a.pos.x + nx * a.radius,
    y: a.pos.y + ny * a.radius,
  };

  return { kind: 'impact', strength: impact, pos: at, defender };
}

// Returns the spin actually lost by the defender (for picking who got hit harder).
function applyDrain(attacker: Top, defender: Top, impact: number): number {
  const mult = TYPE_MATRIX[attacker.type][defender.type];
  const shield = defender.shielding ? TUNING.shieldDrainMul : 1;
  // Boon modifiers: attacker's dealMul scales output, defender's takeMul scales intake.
  const loss = TUNING.spinDrainScale * impact * mult * shield * attacker.dealMul * defender.takeMul;
  defender.spin = Math.max(0, defender.spin - loss);
  // Lifesteal: attacker recovers a fraction of the spin it drained (capped at maxSpin).
  if (attacker.lifesteal > 0) {
    attacker.spin = Math.min(attacker.maxSpin, attacker.spin + loss * attacker.lifesteal);
  }
  return loss;
}
