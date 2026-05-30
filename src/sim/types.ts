// src/sim/types.ts
// THE CONTRACT. Foundation owns this file; everyone imports from here.
// DO NOT redefine these types elsewhere.

export type Vec2 = { x: number; y: number };

export type TopType = 'attack' | 'defense' | 'stamina' | 'balance';

export type TopState = 'spinning' | 'wobbling' | 'dead';

export interface Top {
  id: 'player' | 'enemy';
  type: TopType;
  pos: Vec2;
  vel: Vec2;
  spin: number;        // angular momentum / health proxy; 0 = dead
  maxSpin: number;
  radius: number;
  mass: number;
  state: TopState;
  dashCooldown: number;   // seconds remaining
  shielding: boolean;
  angle: number;          // visual spin angle (radians)
  specialCharge: number;  // 0..1 — fills from combat; at 1 the Spirit move is ready
  // --- Phase 3 boon modifiers (neutral defaults: 1, 1, 1, 0, 1) ---
  dealMul: number;        // outgoing spin-drain multiplier (attack)
  takeMul: number;        // incoming spin-drain multiplier (defense; <1 = tankier)
  speedMul: number;       // move speed multiplier
  lifesteal: number;      // 0..1 — fraction of drain dealt returned as spin
  dashCdMul: number;      // dash cooldown multiplier (<1 = faster dashes)
  // --- Parts modifiers (deltas applied over the per-type base; neutral = 1) ---
  ringoutRisk: number;    // >1 = weaker centering (Tip drifts toward rim); default 1
  partDecayMul: number;   // multiplies passive decay on top of the type's base; default 1
  // --- collision engagement grace (front-loaded drain) ---
  contactTimer: number;   // seconds of "still engaged with the last opponent" grace
                          // remaining; >0 means contact this tick is a GRIND (reduced
                          // drain), 0 means the next hit is FRESH (full drain). default 0
}

export interface InputState {
  move: Vec2;          // normalized direction, magnitude 0..1
  dash: boolean;
  shield: boolean;
  special?: boolean;   // release the Spirit move when charged
}

export type SimEvent =
  | { kind: 'impact'; strength: number; pos: Vec2; defender: Top['id']; fresh?: boolean; bounce?: boolean }
  | { kind: 'dash'; who: Top['id'] }
  | { kind: 'wobble'; who: Top['id'] }
  | { kind: 'ringout'; who: Top['id'] }
  | { kind: 'ko'; who: Top['id'] }
  | { kind: 'special'; who: Top['id']; charge: number };

export interface GameState {
  tops: Top[];                 // [player, enemy]
  arenaRadius: number;
  status: 'playing' | 'won' | 'lost';
  elapsed: number;             // seconds
}

export const TUNING = {
  arenaRadius: 6,
  topRadius: 0.5,
  baseMass: 1,
  maxSpin: 140,                  // bigger spin pool → longer, tenser fights (was 100)
  spinDecayPerSec: 0.8,          // passive bleed = slow backstop only (was 0.9/1.5); collisions decide fights
  accel: 18,
  maxSpeed: 7,
  friction: 4,
  dashImpulse: 9,
  dashCooldown: 1.2,
  dashSpinCost: 11,              // ~8% of the 140 pool (scaled from 8/100)
  bowlPull: 2.2,
  knockbackScale: 1.0,
  restitution: 0.8,             // collision bounciness 0..1 (was hardcoded in physics)
  spinDrainScale: 0.13,         // softer per-hit chip (~0.8% normal / ~2% hard of the 140 pool); was 0.22/0.6
  // --- front-loaded collision drain (the FIRST clash hurts; grinding is gentle) ---
  contactGraceSeconds: 0.45,    // after a hit the pair stays "engaged" this long; contact
                                // within the window is a grind. Re-hitting after a >0.45s
                                // separation counts as a fresh slam again.
  grindDrainMul: 0.12,          // sustained-contact ticks drain only 12% of the fresh rate
  // --- overwhelming-attack bounce (a strong hit knocks the weak top back) ---
  bounceAdvantage: 1.3,         // fresh-hit advantage (typeMatrix x dealMul x defender.takeMul)
                                // at/above this triggers the knockback bounce
  bounceScale: 0.9,             // bonus separation impulse = (advantage-1) * impact * this
  bounceMaxSpeed: 5,            // clamp on the defender's bonus separation speed (< maxSpeed 7,
                                // and recoverable by bowlPull so it can't trivially ring-out)
  shieldDrainMul: 0.45,
  shieldKnockbackMul: 0.6,
  wobbleThreshold: 35,          // keep the wobble band at 25% of the new 140 pool (was 25 of 100)
  ringoutGrace: 0.25,
  // --- Phase 2 ---
  specialChargePerImpact: 0.05, // special charge (0..1) gained per unit impact, per top
  specialLungeSpeed: 16,
  specialShockRadius: 2.6,
  specialKnockback: 15,
  specialSpinDamage: 28,        // ~20% finisher of the 140 pool (scaled from 20/100)
  spiritStaminaHeal: 17,        // spin restored by the stamina spirit buff (~12% of pool; scaled from 12/100)
  spiritAttackKnockback: 10,    // extra knockback added by the attack spirit buff
  launchMinSpinFrac: 0.85,      // tops start near-full (was 0.7 — they began 30% down)
  launchBonusFrac: 0.25,        // perfect launch = 1.10x overcharge; tighter launch spread (was 0.45)
  launchSweepSpeed: 1.3,        // launch power units per second (triangle 0..1)
  enemyLaunchTarget: 0.85,      // AI locks its launch around here
  roundOverSeconds: 1.8,        // auto-advance delay between rounds
  // --- Phase 3 (run loop) ---
  runBaseSkill: 0.15,           // AI skill at fight 1 (timid)
  runSkillPerFight: 0.13,       // AI skill gained per fight cleared
  coinsPerFightBase: 10,        // coins for clearing a fight (+ fight number * step)
  coinsPerFightStep: 5,
  coinsSkipBonus: 8,            // bonus coins for skipping a boon
  // --- debug/tuning ---
  // aiSkillOverride: -1 => use the per-fight difficulty ramp; 0..1 => force that skill.
  aiSkillOverride: -1,
};
// NOTE: intentionally NOT `as const` — the live tuning panel (ui/tuner.ts) mutates
// these fields at runtime, and the sim reads them per tick so changes apply live.

export type MatchPhase = 'launch' | 'fighting' | 'roundOver' | 'matchOver';

export interface LaunchState {
  power: number;                 // 0..1 sweeping bar
  dir: 1 | -1;                   // sweep direction
  locked: { player: boolean; enemy: boolean };
  t: number;                     // seconds elapsed in the launch phase (auto-lock failsafe)
}

export interface MatchState {
  phase: MatchPhase;
  round: number;                 // 1-based
  score: { player: number; enemy: number };
  winsNeeded: number;            // 2 = best of 3
  game: GameState;
  playerType: TopType;
  enemyType: TopType;
  launch: LaunchState;
  roundWinner: Top['id'] | null;
  matchWinner: Top['id'] | null;
  roundOverTimer: number;        // counts down during 'roundOver'
}
