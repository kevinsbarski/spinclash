// src/sim/match.ts  (PURE — no Three.js imports)
import {
  TUNING,
  type GameState,
  type InputState,
  type MatchState,
  type SimEvent,
  type Top,
  type TopType,
} from './types';
import { createTop, passiveDecayMul, updateTopState } from './top';
import { applyBowlAndRingout, integrateMovement, resolveCollision, typeMultiplier } from './physics';
import { computeAiInput } from './ai';

export function createInitialState(
  playerType: TopType = 'balance',
  enemyType: TopType = 'attack',
): GameState {
  return {
    tops: [
      createTop({ id: 'player', type: playerType, pos: { x: -TUNING.arenaRadius * 0.4, y: 0 } }),
      createTop({ id: 'enemy', type: enemyType, pos: { x: TUNING.arenaRadius * 0.4, y: 0 } }),
    ],
    arenaRadius: TUNING.arenaRadius,
    status: 'playing',
    elapsed: 0,
  };
}

// Try to launch a dash for `top` in direction `dir`. Costs spin, sets a high
// velocity impulse, starts the cooldown. Emits 'dash' when it fires; else null.
function tryDash(top: Top, dir: { x: number; y: number }): SimEvent | null {
  if (top.state === 'dead') return null;
  if (top.dashCooldown > 0) return null;
  if (top.spin <= TUNING.dashSpinCost) return null;

  const m = Math.hypot(dir.x, dir.y);
  if (m <= 1e-6) return null;

  top.vel.x = (dir.x / m) * TUNING.dashImpulse;
  top.vel.y = (dir.y / m) * TUNING.dashImpulse;
  top.spin = Math.max(0, top.spin - TUNING.dashSpinCost);
  top.dashCooldown = TUNING.dashCooldown * top.dashCdMul; // boon: faster dashes
  return { kind: 'dash', who: top.id };
}

// The Spirit move: erupt the bey's avatar, lunge toward the opponent and, if in
// range, deliver a type-scaled shockwave (knockback + spin damage) PLUS a themed
// per-type spirit buff. `charge` is captured here (the caller zeroes it after) so
// the render layer can scale the avatar by how full the meter was.
export function triggerSpecial(self: Top, opponent: Top, charge = self.specialCharge): SimEvent[] {
  const events: SimEvent[] = [{ kind: 'special', who: self.id, charge }];

  const dx = opponent.pos.x - self.pos.x;
  const dy = opponent.pos.y - self.pos.y;
  const d = Math.hypot(dx, dy) || 1e-6;
  const ux = dx / d;
  const uy = dy / d;

  // Lunge.
  self.vel.x = ux * TUNING.specialLungeSpeed;
  self.vel.y = uy * TUNING.specialLungeSpeed;

  // Themed spirit buff (small immediate mechanical effect; no timers):
  //  STAMINA serpent / DEFENSE turtle restore spin (turtle = smaller "harden"),
  //  BALANCE tiger restores a little; ATTACK phoenix's bonus is extra knockback
  //  applied in the shockwave below.
  if (self.type === 'stamina') {
    self.spin = Math.min(self.maxSpin, self.spin + TUNING.spiritStaminaHeal);
  } else if (self.type === 'defense') {
    self.spin = Math.min(self.maxSpin, self.spin + TUNING.spiritStaminaHeal * 0.5);
  } else if (self.type === 'balance') {
    self.spin = Math.min(self.maxSpin, self.spin + TUNING.spiritStaminaHeal * 0.4);
  }

  // Shockwave on a nearby, living opponent.
  if (opponent.state !== 'dead' && d < TUNING.specialShockRadius) {
    // ATTACK phoenix adds extra knockback on the spirit hit; BALANCE a little.
    const attackBonus =
      self.type === 'attack'
        ? TUNING.spiritAttackKnockback
        : self.type === 'balance'
          ? TUNING.spiritAttackKnockback * 0.4
          : 0;
    const kb =
      (opponent.shielding
        ? TUNING.specialKnockback * TUNING.shieldKnockbackMul
        : TUNING.specialKnockback) + attackBonus;
    opponent.vel.x += (ux * kb) / opponent.mass;
    opponent.vel.y += (uy * kb) / opponent.mass;

    const shield = opponent.shielding ? TUNING.shieldDrainMul : 1;
    const dmg = TUNING.specialSpinDamage * typeMultiplier(self.type, opponent.type) * shield;
    opponent.spin = Math.max(0, opponent.spin - dmg);

    events.push({
      kind: 'impact',
      strength: TUNING.specialLungeSpeed,
      pos: { x: opponent.pos.x, y: opponent.pos.y },
      defender: opponent.id,
    });
  }
  return events;
}

// Advance one round tick. Returns events and sets state.status.
// `aiSkill` (0..1) scales enemy aggression — driven by the run ladder.
export function step(
  state: GameState,
  playerInput: InputState,
  dt: number,
  aiSkill = 1,
): SimEvent[] {
  const events: SimEvent[] = [];
  if (state.status !== 'playing') return events;

  const player = state.tops.find((t) => t.id === 'player')!;
  const enemy = state.tops.find((t) => t.id === 'enemy')!;

  const enemyInput = computeAiInput(enemy, player, state.arenaRadius, aiSkill);
  const inputs: Array<[Top, InputState]> = [
    [player, playerInput],
    [enemy, enemyInput],
  ];

  // 1) shield state + dash impulses
  for (const [top, input] of inputs) {
    top.shielding = !!input.shield && top.state !== 'dead';
    if (input.dash) {
      const dir = lenSq(input.move) > 1e-6 ? input.move : facingFallback(top);
      const ev = tryDash(top, dir);
      if (ev) events.push(ev);
    }
  }

  // 1b) Spirit move (consumes a full charge)
  for (const [top, input] of inputs) {
    if (input.special && top.specialCharge >= 1 && top.state !== 'dead') {
      const opp = top.id === 'player' ? enemy : player;
      events.push(...triggerSpecial(top, opp));
      top.specialCharge = 0;
    }
  }

  // 2) integrate movement
  for (const [top, input] of inputs) integrateMovement(top, input, dt);

  // 3) bowl pull + ring-out detection (lethal)
  for (const [top] of inputs) {
    const ev = applyBowlAndRingout(top, state.arenaRadius, dt);
    if (ev) {
      events.push(ev);
      top.spin = 0;
    }
  }

  // 4) collision (single pair) — knockback + spin drain, and charge both tops.
  // Only FRESH clashes return an event (grind ticks chip spin silently), so charge
  // and juice fire per real hit, not every frame two tops are ground together.
  const hit = resolveCollision(player, enemy, dt);
  if (hit && hit.kind === 'impact') {
    events.push(hit);
    const gain = TUNING.specialChargePerImpact * hit.strength;
    player.specialCharge = Math.min(1, player.specialCharge + gain);
    enemy.specialCharge = Math.min(1, enemy.specialCharge + gain);
  }

  // 5) passive spin decay (per-type; wobbling + shielding drain faster)
  for (const [top] of inputs) {
    if (top.state === 'dead') continue;
    let drain = TUNING.spinDecayPerSec * passiveDecayMul(top.type) * top.partDecayMul;
    if (top.state === 'wobbling') drain *= 2;
    if (top.shielding) drain *= 1.5;
    top.spin = Math.max(0, top.spin - drain * dt);
  }

  // 6) state transitions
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

// ============================== MATCH LAYER ================================
// Wraps the round sim with a launch minigame + best-of-N round scoring.

export function createMatch(
  playerType: TopType,
  enemyType: TopType,
  winsNeeded = 2,
): MatchState {
  return {
    phase: 'launch',
    round: 1,
    score: { player: 0, enemy: 0 },
    winsNeeded,
    game: createInitialState(playerType, enemyType),
    playerType,
    enemyType,
    launch: { power: 0, dir: 1, locked: { player: false, enemy: false }, t: 0 },
    roundWinner: null,
    matchWinner: null,
    roundOverTimer: 0,
  };
}

// Starting spin from launch power: poor launch ~0.7x, perfect ~1.15x (overcharge).
function applyLaunch(top: Top, power: number): void {
  const frac = TUNING.launchMinSpinFrac + TUNING.launchBonusFrac * clamp01(power);
  top.spin = top.maxSpin * frac;
}

function stepLaunch(m: MatchState, lockPlayer: boolean, dt: number): SimEvent[] {
  const L = m.launch;
  L.t += dt;

  // Triangle sweep 0..1.
  L.power += L.dir * TUNING.launchSweepSpeed * dt;
  if (L.power >= 1) {
    L.power = 1;
    L.dir = -1;
  } else if (L.power <= 0) {
    L.power = 0;
    L.dir = 1;
  }

  const player = m.game.tops.find((t) => t.id === 'player')!;
  const enemy = m.game.tops.find((t) => t.id === 'enemy')!;

  // Enemy auto-locks near its target on the way up.
  if (!L.locked.enemy && L.dir === 1 && L.power >= TUNING.enemyLaunchTarget) {
    applyLaunch(enemy, L.power);
    L.locked.enemy = true;
  }

  // Player locks on input, or auto-locks after a grace so the game never stalls.
  if (!L.locked.player && (lockPlayer || L.t > 3)) {
    applyLaunch(player, L.power);
    L.locked.player = true;
  }

  if (L.locked.player && L.locked.enemy) m.phase = 'fighting';
  return [];
}

export function nextRound(m: MatchState): void {
  m.round += 1;
  m.game = createInitialState(m.playerType, m.enemyType);
  m.launch = { power: 0, dir: 1, locked: { player: false, enemy: false }, t: 0 };
  m.roundWinner = null;
  m.roundOverTimer = 0;
  m.phase = 'launch';
}

// Master tick. `lockPlayer` is the edge-triggered launch lock (Space during launch).
// `aiSkill` (0..1) scales enemy aggression for this match.
export function stepMatch(
  m: MatchState,
  playerInput: InputState,
  lockPlayer: boolean,
  dt: number,
  aiSkill = 1,
): SimEvent[] {
  switch (m.phase) {
    case 'launch':
      return stepLaunch(m, lockPlayer, dt);

    case 'fighting': {
      const events = step(m.game, playerInput, dt, aiSkill);
      if (m.game.status !== 'playing') {
        const winner: Top['id'] = m.game.status === 'won' ? 'player' : 'enemy';
        m.roundWinner = winner;
        m.score[winner] += 1;
        if (m.score[winner] >= m.winsNeeded) {
          m.phase = 'matchOver';
          m.matchWinner = winner;
        } else {
          m.phase = 'roundOver';
          m.roundOverTimer = TUNING.roundOverSeconds;
        }
      }
      return events;
    }

    case 'roundOver': {
      m.roundOverTimer -= dt;
      if (m.roundOverTimer <= 0) nextRound(m);
      return [];
    }

    case 'matchOver':
    default:
      return [];
  }
}

// --- helpers ---
function lenSq(v: { x: number; y: number }): number {
  return v.x * v.x + v.y * v.y;
}
function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
function facingFallback(top: Top): { x: number; y: number } {
  if (lenSq(top.vel) > 1e-6) return { x: top.vel.x, y: top.vel.y };
  return { x: 1, y: 0 };
}
