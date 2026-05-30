// src/sim/types.ts
// THE CONTRACT. Foundation owns this file; everyone imports from here.
// DO NOT redefine these types elsewhere.

export type Vec2 = { x: number; y: number };

export type TopType = 'attack' | 'defense' | 'balance';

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
}

export interface InputState {
  move: Vec2;          // normalized direction, magnitude 0..1
  dash: boolean;
  shield: boolean;
}

export type SimEvent =
  | { kind: 'impact'; strength: number; pos: Vec2 }
  | { kind: 'dash'; who: Top['id'] }
  | { kind: 'wobble'; who: Top['id'] }
  | { kind: 'ringout'; who: Top['id'] }
  | { kind: 'ko'; who: Top['id'] };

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
  maxSpin: 100,
  spinDecayPerSec: 1.5,
  accel: 18,
  maxSpeed: 7,
  friction: 4,
  dashImpulse: 9,
  dashCooldown: 1.2,
  dashSpinCost: 8,
  bowlPull: 2.2,
  knockbackScale: 1.0,
  spinDrainScale: 0.6,
  shieldDrainMul: 0.45,
  shieldKnockbackMul: 0.6,
  wobbleThreshold: 25,
  ringoutGrace: 0.25,
} as const;
