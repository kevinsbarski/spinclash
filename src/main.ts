// src/main.ts
// Boots the game and drives the flow: type-select screen -> match (launch ->
// fight -> round/match result). Wires input -> stepMatch -> events -> juice/sfx,
// and renders scene + HUD. The loop applies the juice time scale itself, so the
// dt handed to step() here is already scaled (no second multiply).
import { createLoop } from './core/loop';
import { createInput } from './core/input';
import { createScene } from './render/scene';
import { createJuice } from './render/juice';
import { createSfx } from './render/sfx';
import { createHud } from './ui/hud';
import { createTypeSelect } from './ui/typeselect';
import { createInitialState, createMatch, stepMatch } from './sim/match';
import type { MatchState, SimEvent, TopType } from './sim/types';

const ALL_TYPES: TopType[] = ['attack', 'defense', 'stamina', 'balance'];
function chooseEnemyType(): TopType {
  return ALL_TYPES[Math.floor(Math.random() * ALL_TYPES.length)];
}

function main(): void {
  const canvas = document.getElementById('app') as HTMLCanvasElement | null;
  if (!canvas) return;

  // Idle arena rendered behind the type-select screen.
  const preview = createInitialState();
  const scene = createScene(canvas, preview.arenaRadius);
  const juice = createJuice(scene);
  const sfx = createSfx();
  const input = createInput();
  const hud = createHud();

  let match: MatchState | null = null;

  const select = createTypeSelect((playerType) => {
    match = createMatch(playerType, chooseEnemyType(), 2); // best of 3
    input.launchPressed(); // clear any stale Space latch from the menu
  });
  select.show();

  const dt = 1 / 60;
  let realDt = dt;

  const loop = createLoop({
    dt,
    getTimeScale: () => juice.getTimeScale(),
    // scaledDt is already multiplied by the time scale inside the loop.
    step: (scaledDt: number): void => {
      const m = match;
      if (!m) return; // on the select screen — sim paused

      if (m.phase === 'matchOver' && input.restartPressed()) {
        match = null;
        select.show();
        return;
      }

      const playerInput = input.getInput();
      const lock = input.launchPressed();
      const events: SimEvent[] = stepMatch(m, playerInput, lock, scaledDt);
      juice.handle(events);
      sfx.handle(events);
    },
    render: (alpha: number): void => {
      scene.sync(match ? match.game : preview, alpha);
      juice.update(realDt);
      scene.render();
      hud.sync(match);
    },
  });

  let lastFrame = performance.now();
  const rafTick = (now: number): void => {
    realDt = Math.min(0.25, (now - lastFrame) / 1000) || dt;
    lastFrame = now;
    requestAnimationFrame(rafTick);
  };
  requestAnimationFrame(rafTick);

  window.addEventListener('resize', () => scene.resize());
  loop.start();
}

main();
