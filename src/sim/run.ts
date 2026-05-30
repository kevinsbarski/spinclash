// src/sim/run.ts  (PURE — no Three.js imports)
// Endless-ladder roguelike run: launch -> fight -> choose boon -> next (harder)
// fight, until the player loses. Score = fights cleared. Wraps the single-round
// sim (createInitialState/step) directly — each fight is one decisive round.
import {
  TUNING,
  type GameState,
  type InputState,
  type LaunchState,
  type SimEvent,
  type Top,
  type TopType,
} from './types';
import { createInitialState, step } from './match';
import { applyLoadout, createLoadout, makeRng, rollBoons, type Boon, type Loadout } from './boons';
import { applyParts, stockBuild, type Build } from './parts';

export type RunPhase = 'launch' | 'fighting' | 'choosing' | 'gameover';

export interface RunState {
  phase: RunPhase;
  fight: number; // 1-based current fight number
  cleared: number; // fights won this run (score)
  coins: number;
  playerType: TopType;
  build: Build;        // the player's 3-part build (crest sets type)
  loadout: Loadout;
  game: GameState;
  launch: LaunchState;
  offer: Boon[]; // current pick-1-of-3 (empty unless phase==='choosing')
  rng: () => number;
}

const ALL_TYPES: TopType[] = ['attack', 'defense', 'stamina', 'balance'];

// Enemy type cycles so the player faces varied matchups up the ladder.
function enemyTypeForFight(fight: number, rng: () => number): TopType {
  // First fight is a soft Balance; after that, random.
  if (fight === 1) return 'balance';
  return ALL_TYPES[Math.floor(rng() * ALL_TYPES.length)];
}

// AI skill ramps with the fight number (clamped to 1).
export function skillForFight(fight: number): number {
  return Math.min(1, TUNING.runBaseSkill + (fight - 1) * TUNING.runSkillPerFight);
}

function freshLaunch(): LaunchState {
  return { power: 0, dir: 1, locked: { player: false, enemy: false }, t: 0 };
}

// Build the GameState for `fight`, applying the persistent loadout to the player.
function buildFight(run: RunState): GameState {
  const enemyType = enemyTypeForFight(run.fight, run.rng);
  const g = createInitialState(run.playerType, enemyType);
  const player = g.tops.find((t) => t.id === 'player')!;
  // Parts deltas first (over the per-type base), then boons multiply on top.
  applyParts(player, run.build);
  applyLoadout(player, run.loadout);
  // Scale enemy tankiness slightly with depth so later fights aren't trivial.
  const enemy = g.tops.find((t) => t.id === 'enemy')!;
  const depth = 1 + (run.fight - 1) * 0.06;
  enemy.maxSpin *= depth;
  enemy.spin = enemy.maxSpin;
  return g;
}

export function createRun(playerType: TopType, seed = 1, build?: Build): RunState {
  // Default to the all-neutral stock build for the chosen type (preserves balance).
  const playerBuild = build ?? stockBuild(playerType);
  const run: RunState = {
    phase: 'launch',
    fight: 1,
    cleared: 0,
    coins: 0,
    playerType,
    build: playerBuild,
    loadout: createLoadout(),
    game: createInitialState(playerType, 'balance'),
    launch: freshLaunch(),
    offer: [],
    rng: makeRng(seed),
  };
  run.game = buildFight(run);
  return run;
}

function applyLaunchSpin(top: Top, power: number): void {
  const frac = TUNING.launchMinSpinFrac + TUNING.launchBonusFrac * clamp01(power);
  top.spin = top.maxSpin * frac;
}

function stepLaunch(run: RunState, lockPlayer: boolean, dt: number): void {
  const L = run.launch;
  L.t += dt;
  L.power += L.dir * TUNING.launchSweepSpeed * dt;
  if (L.power >= 1) { L.power = 1; L.dir = -1; }
  else if (L.power <= 0) { L.power = 0; L.dir = 1; }

  const player = run.game.tops.find((t) => t.id === 'player')!;
  const enemy = run.game.tops.find((t) => t.id === 'enemy')!;

  if (!L.locked.enemy && L.dir === 1 && L.power >= TUNING.enemyLaunchTarget) {
    applyLaunchSpin(enemy, L.power);
    L.locked.enemy = true;
  }
  if (!L.locked.player && (lockPlayer || L.t > 3)) {
    applyLaunchSpin(player, L.power);
    L.locked.player = true;
  }
  if (L.locked.player && L.locked.enemy) run.phase = 'fighting';
}

function coinsForClear(fight: number): number {
  return TUNING.coinsPerFightBase + fight * TUNING.coinsPerFightStep;
}

// Master run tick. Returns sim events (only during 'fighting').
export function stepRun(
  run: RunState,
  playerInput: InputState,
  lockPlayer: boolean,
  dt: number,
): SimEvent[] {
  switch (run.phase) {
    case 'launch':
      stepLaunch(run, lockPlayer, dt);
      return [];

    case 'fighting': {
      const skill =
        TUNING.aiSkillOverride >= 0 ? TUNING.aiSkillOverride : skillForFight(run.fight);
      const events = step(run.game, playerInput, dt, skill);
      if (run.game.status === 'won') {
        run.cleared += 1;
        run.coins += coinsForClear(run.fight);
        run.offer = rollBoons(run.rng, 3);
        run.phase = 'choosing';
      } else if (run.game.status === 'lost') {
        run.phase = 'gameover';
      }
      return events;
    }

    case 'choosing':
    case 'gameover':
    default:
      return [];
  }
}

// Player picks a boon by index (or skips with -1). Advances to the next fight.
export function chooseBoon(run: RunState, index: number): void {
  if (run.phase !== 'choosing') return;
  if (index >= 0 && index < run.offer.length) {
    run.offer[index].apply(run.loadout);
  } else {
    run.coins += TUNING.coinsSkipBonus; // skip pays a small coin bonus
  }
  run.offer = [];
  run.fight += 1;
  run.game = buildFight(run);
  run.launch = freshLaunch();
  run.phase = 'launch';
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
