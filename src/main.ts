// src/main.ts  (Integration owns)
// Wires: input -> match.step (AI is computed inside step) -> events -> juice.handle + sfx.handle ;
// the loop's fixed step is scaled by juice.getTimeScale() so hit-stop/slow-mo affect the sim;
// render = scene.sync(alpha) + juice.update(realDt) + scene.render() + hud.sync(state).
import { createLoop } from './core/loop';
import { createInput } from './core/input';
import { createScene } from './render/scene';
import { createJuice } from './render/juice';
import { createSfx } from './render/sfx';
import { createHud } from './ui/hud';
import { createInitialState, reset, step } from './sim/match';
import type { SimEvent } from './sim/types';

function main(): void {
  const canvas = document.getElementById('app') as HTMLCanvasElement | null;
  if (!canvas) return;

  const state = createInitialState();
  const scene = createScene(canvas, state.arenaRadius);
  const juice = createJuice(scene);
  const sfx = createSfx();
  const input = createInput();
  const hud = createHud();

  const dt = 1 / 60; // fixed simulation timestep (60Hz)

  // Real wall-clock seconds elapsed for the frame currently being rendered.
  // The juice layer ticks its own timers (hit-stop / shake / sparks) on REAL
  // time so the visuals keep animating even while the sim is frozen.
  let realDt = dt;

  const loop = createLoop({
    dt,
    getTimeScale: () => juice.getTimeScale(),
    step: (fixedDt: number): void => {
      // Instant restart: R resets the match at any time (spec: instant R restart).
      if (input.restartPressed()) {
        reset(state);
      }

      // Scale the simulation step by the juice time scale.
      //  - timeScale === 1  -> normal speed
      //  - 0 < timeScale < 1 -> slow-mo (KO)
      //  - timeScale === 0   -> hit-stop: sim advances by 0 (paused) but the
      //    fixed-timestep loop keeps running and rendering every frame.
      const simDt = fixedDt * juice.getTimeScale();

      // The match orchestrator reads player input and computes enemy AI input
      // internally (computeAiInput), so we only feed it the player's input.
      const playerInput = input.getInput();
      const events: SimEvent[] = step(state, playerInput, simDt);

      // Fan the sim events out to the presentation layers.
      juice.handle(events);
      sfx.handle(events);
    },
    render: (alpha: number): void => {
      scene.sync(state, alpha);
      juice.update(realDt); // real-time juice tick (shake/sparks/hit-stop timers)
      scene.render();
      hud.sync(state);
    },
  });

  // Track real frame time for juice.update(); rAF timestamps are in ms.
  let lastFrame = performance.now();
  const rafTick = (now: number): void => {
    realDt = Math.min(0.25, (now - lastFrame) / 1000) || dt;
    lastFrame = now;
    requestAnimationFrame(rafTick);
  };
  requestAnimationFrame(rafTick);

  // Keep the renderer matched to the window/canvas size.
  window.addEventListener('resize', () => scene.resize());

  loop.start();
}

main();
