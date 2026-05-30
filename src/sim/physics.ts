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

// Bleed the per-pair engagement grace for one top (used on ticks where the pair is
// NOT in fresh, closing contact). Once it reaches 0 the next clash counts as FRESH.
function decayContact(t: Top, dt: number): void {
  t.contactTimer = Math.max(0, t.contactTimer - dt);
}

// Attacker's effective damage advantage over the defender this hit: the type-matrix
// edge folded with the attacker's output boon and the defender's intake fragility.
// >= TUNING.bounceAdvantage means an "overwhelming" hit that knocks the loser back.
function advantage(attacker: Top, defender: Top): number {
  return TYPE_MATRIX[attacker.type][defender.type] * attacker.dealMul * defender.takeMul;
}

// Collision: two channels.
//  (1) knockback — elastic-ish impulse along the contact normal (conserves momentum).
//  (2) spin drain — FRONT-LOADED: the first clash of an engagement drains at full
//      rate; while the two stay ground together it drains only TUNING.grindDrainMul
//      of that (and emits no impact event), so sustained contact bleeds slowly. A
//      pair that separates for > contactGraceSeconds re-arms a fresh full hit.
//  (3) bounce — on a FRESH hit where the attacker overwhelms the defender (type/stat
//      advantage >= bounceAdvantage), the loser gets a bounded extra shove away.
// Returns an 'impact' event (strength = closing speed) only on a FRESH clash; returns
// null when not overlapping, separating, or merely grinding.
export function resolveCollision(a: Top, b: Top, dt = 1 / 60): SimEvent | null {
  if (a.state === 'dead' || b.state === 'dead') return null;

  const dx = b.pos.x - a.pos.x;
  const dy = b.pos.y - a.pos.y;
  const dist = Math.hypot(dx, dy);
  const minDist = a.radius + b.radius;
  if (dist >= minDist || dist <= 1e-6) {
    decayContact(a, dt);
    decayContact(b, dt);
    return null;
  }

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
  // still corrected position above. The engagement grace bleeds while apart.
  if (vAN > 0) {
    decayContact(a, dt);
    decayContact(b, dt);
    return null;
  }

  // A closing contact this tick. Is it a FRESH slam (grace expired) or a GRIND
  // (still inside the engagement window from a recent hit)?
  const fresh = a.contactTimer <= 1e-9;
  // (Re)arm the engagement window for both — single pair, kept in lockstep.
  a.contactTimer = TUNING.contactGraceSeconds;
  b.contactTimer = TUNING.contactGraceSeconds;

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

  // --- spin drain channel (front-loaded) ---
  const impact = Math.abs(vAN);
  const drainMul = fresh ? 1 : TUNING.grindDrainMul;
  const bLoss = applyDrain(a, b, impact, drainMul); // a attacks b
  const aLoss = applyDrain(b, a, impact, drainMul); // b attacks a
  // The "defender" for feedback = the top that lost the most spin (got hit harder).
  const defender: Top['id'] = bLoss >= aLoss ? b.id : a.id;

  // --- bounce channel (fresh, overwhelming hits only) ---
  let bounce = false;
  if (fresh) {
    const advAB = advantage(a, b); // a overwhelming b
    const advBA = advantage(b, a); // b overwhelming a
    if (advAB >= TUNING.bounceAdvantage && advAB >= advBA) {
      bounce = applyBounce(b, nx, ny, advAB, impact); // shove B away (+n)
    } else if (advBA >= TUNING.bounceAdvantage) {
      bounce = applyBounce(a, -nx, -ny, advBA, impact); // shove A away (-n)
    }
  }

  // Grind ticks still chip spin (so matches converge) but stay SILENT: no impact
  // event => no juice spark and no special-charge accrual every frame.
  if (!fresh) return null;

  // Contact point sits on the line between the two tops (A's surface toward B).
  const at: { x: number; y: number } = {
    x: a.pos.x + nx * a.radius,
    y: a.pos.y + ny * a.radius,
  };

  return { kind: 'impact', strength: impact, pos: at, defender, fresh: true, bounce };
}

// Push the out-classed top away along (dx,dy) with a bounded bonus separation speed
// (capped well below maxSpeed and recoverable by bowlPull, so it can't ring-out
// cheaply). Reduced if that top is shielding. Returns true if a bounce was applied.
function applyBounce(loser: Top, dirX: number, dirY: number, adv: number, impact: number): boolean {
  const shield = loser.shielding ? TUNING.shieldKnockbackMul : 1;
  const bonus = Math.min((adv - 1) * impact * TUNING.bounceScale * shield, TUNING.bounceMaxSpeed);
  if (bonus <= 1e-6) return false;
  loser.vel.x += dirX * bonus;
  loser.vel.y += dirY * bonus;
  return true;
}

// Returns the spin actually lost by the defender (for picking who got hit harder).
function applyDrain(attacker: Top, defender: Top, impact: number, drainMul: number): number {
  const mult = TYPE_MATRIX[attacker.type][defender.type];
  const shield = defender.shielding ? TUNING.shieldDrainMul : 1;
  // Boon modifiers: attacker's dealMul scales output, defender's takeMul scales intake.
  // drainMul front-loads the engagement: 1 on a fresh slam, grindDrainMul while ground together.
  const loss =
    TUNING.spinDrainScale * impact * mult * shield * attacker.dealMul * defender.takeMul * drainMul;
  defender.spin = Math.max(0, defender.spin - loss);
  // Lifesteal: attacker recovers a fraction of the spin it drained (capped at maxSpin).
  if (attacker.lifesteal > 0) {
    attacker.spin = Math.min(attacker.maxSpin, attacker.spin + loss * attacker.lifesteal);
  }
  return loss;
}
