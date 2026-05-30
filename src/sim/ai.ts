// src/sim/ai.ts  (PURE — no Three.js imports)
import { TUNING, type InputState, type Top } from './types';

// One readable, telegraphed behavior:
//  - Seek the opponent (move toward them).
//  - When close & roughly closing in, dash into them (if off cooldown).
//  - Shield when very close and on the back foot (low spin / wobbling).
//  - When wobbling, retreat toward the center to survive (avoid ring-out).
const DASH_RANGE = 2.5; // start considering a dash when within this distance
const SHIELD_RANGE = 1.4; // shield only at point-blank range

export function computeAiInput(self: Top, opponent: Top, arenaRadius: number): InputState {
  if (self.state === 'dead' || opponent.state === 'dead') {
    return { move: { x: 0, y: 0 }, dash: false, shield: false, special: false };
  }

  const toOppX = opponent.pos.x - self.pos.x;
  const toOppY = opponent.pos.y - self.pos.y;
  const dist = Math.hypot(toOppX, toOppY) || 1e-6;

  // Wobbling -> retreat toward the center (survival > aggression).
  if (self.state === 'wobbling') {
    const c = Math.hypot(self.pos.x, self.pos.y);
    const move =
      c > 1e-6
        ? { x: -self.pos.x / c, y: -self.pos.y / c }
        : { x: 0, y: 0 };
    return { move, shield: dist < SHIELD_RANGE, dash: false, special: false };
  }

  // Seek: normalized direction toward the opponent.
  const seek = { x: toOppX / dist, y: toOppY / dist };

  // Avoid self-ringout: if near the rim and the opponent is even further out, bias
  // the move back toward center so we don't get baited off the edge.
  const selfFromCenter = Math.hypot(self.pos.x, self.pos.y);
  let move = seek;
  if (selfFromCenter > arenaRadius * 0.8) {
    const inwardX = -self.pos.x / (selfFromCenter || 1e-6);
    const inwardY = -self.pos.y / (selfFromCenter || 1e-6);
    let mx = seek.x * 0.4 + inwardX * 0.6;
    let my = seek.y * 0.4 + inwardY * 0.6;
    const m = Math.hypot(mx, my) || 1e-6;
    move = { x: mx / m, y: my / m };
  }

  // Dash decision: in range, off cooldown, and we have spin to spare for the cost.
  const canDash =
    self.dashCooldown <= 0 &&
    dist < DASH_RANGE &&
    self.spin > TUNING.dashSpinCost + TUNING.wobbleThreshold;

  // Shield when point-blank and not in a position to attack (defensive read).
  const shield = !canDash && dist < SHIELD_RANGE && self.spin < self.maxSpin * 0.5;

  // Unleash the Spirit move when charged and the opponent is within striking range.
  const special = self.specialCharge >= 1 && dist < DASH_RANGE * 1.3;

  return { move, dash: canDash, shield, special };
}
