# SpinClash — Phase 1 Design ("Identity Slice")

> Working title. 3D browser beyblade arena game. Phase 1 goal: **nail the keyboard movement + combat feel.**

> **Reconciled 2026-05-30 (post-build):** Phase 1 shipped & verified working. The implemented `src/sim/types.ts` is the authoritative contract; the type/tuning blocks below were updated to match the real code (the original pseudo-types diverged: gameplay plane is XY not XZ, type/state enums are lowercase, `SimEvent` uses `kind`, `GameState` uses `elapsed`, and `TUNING` carries no `dt`/`typeMatrix` — juice owns its own constants in `render/juice.ts`, and the deal-multiplier matrix lives in `sim/physics.ts`). Note: only 3 top types shipped (`attack`/`defense`/`balance`); **Phase 2 adds `stamina` + the full soft triangle.**

## Decisions (locked)

- **Rendering:** Three.js, flat-shaded / low-poly arcade look, fixed **angled 3/4 overhead** camera.
- **Physics:** hand-rolled, **no 3D physics library**. Gameplay is 2D (circles on the XZ plane); 3D is presentation only.
- **Architecture:** the **simulation is pure and headless**; Three.js only reads sim state to draw it. Sim is unit-tested with Vitest; rendering/juice verified by running.
- **Sim → Render contract:** each sim tick returns a list of **events** (`impact`, `dash`, `ringout`, `ko`, `wobble`). The render/juice/sfx layer consumes events — sim never imports Three.js.
- **Focus:** single-player. Single round, win by **ring-out OR spin-out**, instant **R** restart.
- **Stack:** Vite + TypeScript + Three.js; Vitest for sim tests. Node 24.

## Module layout (each small, single-purpose)

| Module | Responsibility | Pure? | Owner phase |
|---|---|---|---|
| `src/sim/types.ts` | Shared types: `Vec2`, `Top`, `GameState`, `SimEvent`, `InputState`, tuning constants | yes | Foundation |
| `src/sim/physics.ts` | `integrate()` (accel/friction), bowl pull, circle-circle impulse + spin-drain, ring-out test → emits events | yes | Simulation |
| `src/sim/top.ts` | Top factory + state machine `SPINNING → WOBBLING → DEAD` | yes | Simulation |
| `src/sim/match.ts` | `step(state, inputs, dt)` orchestrator + win detection + `reset()` | yes | Simulation |
| `src/sim/ai.ts` | One readable, telegraphed AI → produces an `InputState` for the enemy | yes | Simulation |
| `src/core/loop.ts` | Fixed-timestep accumulator + interpolation alpha + global `timeScale` (hit-stop/slow-mo) | yes-ish | Integration |
| `src/core/input.ts` | Per-frame keyboard state map (flags flipped in keydown/keyup, read per frame); bindings | no | Presentation |
| `src/render/scene.ts` | Three.js scene, angled camera, lights, flat-shaded bowl + top meshes, trails; `sync(state, alpha)` | no | Presentation |
| `src/render/juice.ts` | Consumes events: hit-stop, trauma shake, sparks, white-flash, squash/stretch, KO slow-mo + push-in | no | Presentation |
| `src/render/sfx.ts` | WebAudio pitched impact/dash/ko sounds (consumes events) | no | Presentation |
| `src/ui/hud.ts` | Spin bars, WIN/LOSE banner, "press R" | no | Presentation |
| `src/main.ts` | Bootstrap: create state, loop, wire input→sim→render→juice→sfx→hud; resize | no | Integration |

## Core types (the contract)

```ts
export type Vec2 = { x: number; y: number };            // gameplay plane is XY; render maps y -> world Z
export type TopType = 'attack' | 'defense' | 'balance'; // Phase 2 adds 'stamina'
export type TopState = 'spinning' | 'wobbling' | 'dead';

export interface Top {
  id: 'player' | 'enemy';
  type: TopType;
  pos: Vec2; vel: Vec2;
  spin: number; maxSpin: number;     // stamina/HP, 0 = dead
  radius: number; mass: number;
  state: TopState;
  dashCooldown: number;              // seconds remaining
  shielding: boolean;
  angle: number;                     // visual spin angle (radians)
}

export interface InputState { move: Vec2; dash: boolean; shield: boolean; }  // move normalized, 0..1

export type SimEvent =
  | { kind: 'impact'; strength: number; pos: Vec2 }
  | { kind: 'dash'; who: Top['id'] }
  | { kind: 'wobble'; who: Top['id'] }
  | { kind: 'ringout'; who: Top['id'] }
  | { kind: 'ko'; who: Top['id'] };

export interface GameState {
  tops: Top[];                       // [player, enemy]
  arenaRadius: number;
  status: 'playing' | 'won' | 'lost';
  elapsed: number;                   // seconds
}
```

## Tuning constants (initial — to be felt-tuned)

```ts
// As-built (src/sim/types.ts). Spin is on a 0..100 scale (maxSpin=100).
export const TUNING = {
  arenaRadius: 6, topRadius: 0.5, baseMass: 1, maxSpin: 100,
  spinDecayPerSec: 1.5,           // passive drain
  accel: 18, maxSpeed: 7, friction: 4,
  dashImpulse: 9, dashCooldown: 1.2, dashSpinCost: 8,
  bowlPull: 2.2,
  knockbackScale: 1.0, spinDrainScale: 0.6,
  shieldDrainMul: 0.45, shieldKnockbackMul: 0.6,
  wobbleThreshold: 25,            // absolute spin (not a fraction)
  ringoutGrace: 0.25,
} as const;
// Deal-multiplier matrix (TYPE_MATRIX) lives in sim/physics.ts.
// Hit-stop / KO slow-mo / shake constants live in render/juice.ts (juice owns its tuning).
```

## Physics (the feel)

- **Movement:** `vel += (target - vel) * min(moveAccel*dt, 1)` where `target = moveDir * maxSpeed`; apply `friction` when no input. Diagonals already normalized in input. Integrate `pos += vel*dt`.
- **Bowl:** `vel += -normalize(pos)*bowlPull*|pos|*dt` (pull toward center, stronger near rim). Ring-out when `|pos| > arenaRadius` → `ringout` event.
- **Dash:** sets `vel = facing * dashSpeed` for `dashDuration`, then `dashCooldown`. Dashing near the rim can self-ring-out (risk/reward).
- **Collision (two channels):**
  - *Knockback (impulse):* `n=normalize(B.pos-A.pos); vAN=dot(B.vel-A.vel,n); if(vAN>0) skip; j=-(1+e)*vAN/(1/mA+1/mB); A.vel-=j*n/mA; B.vel+=j*n/mB;` + positional correction.
  - *Spin drain:* `impact=|vAN|; defender.spin -= spinDrainK*impact*typeMatrix[att][def]*(shielding?shieldDrainMult:1)` → `impact` event with `strength=impact`.
- **State machine:** spin>threshold → SPINNING; 0<spin≤threshold → WOBBLING (`wobble` event on entry, reduced control, faster passive drain); spin≤0 → DEAD → `ko` event.
- **Win:** opponent DEAD or ring-out'd while you're alive → `status='won'`; reverse → `'lost'`.

## AI (one readable behavior)

Seek the player (accelerate toward them); when roughly aligned and within dash range, **telegraph** (brief pause/wind-up flagged so render can show it) then dash; retreat toward center when in WOBBLING. Outputs an `InputState`. No difficulty tiers yet.

## Loop

Gaffer fixed-timestep accumulator with `timeScale` (juice can set <1 for slow-mo, 0 for hit-stop):
```
frameTime = clamp(now-last, 0, 0.25); acc += frameTime;
while (acc >= dt) { prev=snapshot(state); step(state, inputs, dt*timeScale); acc -= dt; }
render(state, prev, acc/dt);   // interpolate prev->state by alpha
```

## Juice stack (the differentiator — all in Phase 1)

Driven by `SimEvent`s: **hit-stop** (freeze integration 2–8 frames scaled by strength) → **trauma screen-shake** (noise-based camera offset, `shake=trauma²`, gated by `prefers-reduced-motion`) → **spark burst** at impact along normal (pooled particles) → **motion trails** on tops → **white-flash + squash/stretch** on hit → **KO slow-mo** (`timeScale=0.25` ~1s) + camera push-in → **pitched impact SFX** (volume ∝ strength).

## Testing

- **Unit (Vitest, pure sim):** movement integration & friction; diagonal handling; bowl pull + ring-out detection; impulse symmetry (momentum) & lighter-top-flies-further; spin-drain w/ type matrix & shield; state-machine transitions; win/lose detection; AI produces valid input; dash impulse + cooldown.
- **Manual (run):** feel of movement/dash, juice intensity, 60fps, AI beatability.

## Ship-gate (definition of done)

Drive the top with keys → feels weighty + lag-free; dash punchy + risky (can self-ring-out); hits feel powerful (stop+shake+sparks+sound); win/lose by ring-out or spin-out; instant **R** restart; locked 60fps; `npm run build` + `vitest` green.

## Out of scope (deferred to later phases)

Stat/type **upgrades**, parts/shop, roguelike boons, special/spirit move, multiple arenas/hazards, local 2P, menus, leaderboards. (Type matrix exists in code; only one top type shipped.)
