// src/sim/match.ts  (PURE — no Three.js imports)
import { TUNING, type GameState, type InputState, type SimEvent, type Top } from './types';
import { createTop } from './top';
import { updateTopState } from './top';
import { applyBowlAndRingout, integrateMovement, resolveCollision } from './physics';
import { computeAiInput } from './ai';

export function createInitialState(): GameState {
  return {
    tops: [
      createTop({ id: 'player', type: 'balance', pos: { x: -TUNING.arenaRadius * 0.4, y: 0 } }),
      createTop({ id: 'enemy', type: 'attack', pos: { x: TUNING.arenaRadius * 0.4, y: 0 } }),
    ],
    arenaRadius: TUNING.arenaRadius,
    status: 'playing',
    elapsed: 0,
  };
}

// Try to launch a dash for `top` in direction `dir` (already a unit-ish vector).
// Costs spin, sets a high velocity impulse, and starts the cooldown. Emits a 'dash'
// event when it actually fires. No-op if on cooldown / not enough spin / dead.
function tryDash(top: Top, dir: { x: number; y: number }): SimEvent | null {
  if (top.state === 'dead') return null;
  if (top.dashCooldown > 0) return null;
  if (top.spin <= TUNING.dashSpinCost) return null;

  const m = Math.hypot(dir.x, dir.y);
  if (m <= 1e-6) return null;

  const ux = dir.x / m;
  const uy = dir.y / m;
  top.vel.x = ux * TUNING.dashImpulse;
  top.vel.y = uy * TUNING.dashImpulse;
  top.spin = Math.max(0, top.spin - TUNING.dashSpinCost);
  top.dashCooldown = TUNING.dashCooldown;
  return { kind: 'dash', who: top.id };
}

// Advance one tick. Returns the events produced this tick and sets state.status.
export function step(state: GameState, playerInput: InputState, dt: number): SimEvent[] {
  const events: SimEvent[] = [];
  if (state.status !== 'playing') return events;

  const player = state.tops.find((t) => t.id === 'player')!;
  const enemy = state.tops.find((t) => t.id === 'enemy')!;

  const enemyInput = computeAiInput(enemy, player, state.arenaRadius);
  const inputs: Array<[Top, InputState]> = [
    [player, playerInput],
    [enemy, enemyInput],
  ];

  // 1) shield state + dash impulses (dash overrides eased movement for this tick)
  for (const [top, input] of inputs) {
    top.shielding = input.shield && top.state !== 'dead';
    if (input.dash) {
      const dir = lenSq(input.move) > 1e-6 ? input.move : facingFallback(top);
      const ev = tryDash(top, dir);
      if (ev) events.push(ev);
    }
  }

  // 2) integrate movement (ease/friction/clamp + integrate + tick dashCooldown)
  for (const [top, input] of inputs) {
    integrateMovement(top, input, dt);
  }

  // 3) bowl pull + ring-out detection
  for (const [top] of inputs) {
    const ev = applyBowlAndRingout(top, state.arenaRadius, dt);
    if (ev) {
      events.push(ev);
      // ring-out is lethal: zero the spin so the state machine reports KO/death.
      top.spin = 0;
    }
  }

  // 4) collision (single pair) — knockback + spin drain
  const hit = resolveCollision(player, enemy);
  if (hit) events.push(hit);

  // 5) passive spin decay (wobbling drains faster; shielding adds extra drain)
  for (const [top] of inputs) {
    if (top.state === 'dead') continue;
    let drain = TUNING.spinDecayPerSec;
    if (top.state === 'wobbling') drain *= 2;
    if (top.shielding) drain *= 1.5;
    top.spin = Math.max(0, top.spin - drain * dt);
  }

  // 6) state transitions (emit wobble/ko on entry)
  for (const [top] of inputs) {
    const ev = updateTopState(top);
    if (ev) events.push(ev);
  }

  // 7) win / lose detection
  const playerDead = player.state === 'dead';
  const enemyDead = enemy.state === 'dead';
  if (enemyDead && !playerDead) state.status = 'won';
  else if (playerDead && !enemyDead) state.status = 'lost';
  else if (playerDead && enemyDead) state.status = 'lost'; // double-KO favors house

  state.elapsed += dt;
  return events;
}

export function reset(state: GameState): void {
  const fresh = createInitialState();
  state.tops = fresh.tops;
  state.arenaRadius = fresh.arenaRadius;
  state.status = fresh.status;
  state.elapsed = fresh.elapsed;
}

// --- helpers ---
function lenSq(v: { x: number; y: number }): number {
  return v.x * v.x + v.y * v.y;
}

// When dashing with no move input, dash along current velocity, else along +x.
function facingFallback(top: Top): { x: number; y: number } {
  if (lenSq(top.vel) > 1e-6) return { x: top.vel.x, y: top.vel.y };
  return { x: 1, y: 0 };
}
