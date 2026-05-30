// src/main.ts
// Boots the game and drives the flow: type-select -> run (launch -> fight ->
// choose boon -> next/harder fight, until you lose). Wires input -> stepRun ->
// events -> juice/sfx, and renders scene + HUD + the boon-pick overlay.
// The loop applies the juice time scale, so the dt passed to stepRun is already
// scaled (no second multiply).
import { createLoop } from './core/loop';
import { createInput } from './core/input';
import { createScene } from './render/scene';
import { createJuice } from './render/juice';
import { createSfx } from './render/sfx';
import { createHud } from './ui/hud';
import { createBuildSelect } from './ui/buildselect';
import { createBoonPick } from './ui/boonpick';
import { createShop } from './ui/shop';
import { createTuner } from './ui/tuner';
import { createInitialState } from './sim/match';
import { createRun, stepRun, chooseBoon, type RunState } from './sim/run';
import { loadMeta, saveMeta, buy, bankCoins, type Meta } from './sim/meta';
import type { SimEvent } from './sim/types';

function main(): void {
  const canvas = document.getElementById('app') as HTMLCanvasElement | null;
  if (!canvas) return;

  // Idle arena rendered behind the menus.
  const preview = createInitialState();
  const scene = createScene(canvas, preview.arenaRadius);
  const juice = createJuice(scene);
  const sfx = createSfx();
  const input = createInput();
  const hud = createHud();
  createTuner(); // live balance panel — toggle with the ` (backtick) key

  let run: RunState | null = null;
  let seed = 1;
  let meta: Meta = loadMeta(); // persistent coins + unlocked parts

  const boonPick = createBoonPick((index) => {
    if (run) chooseBoon(run, index);
  });

  const select = createBuildSelect(
    (playerType, build) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff; // vary runs without Math.random in sim
      run = createRun(playerType, seed, build);
      scene.setBuild('player', run.build); // assemble the chosen 3-part body + spirit
      input.launchPressed(); // clear any stale Space latch from the menu
    },
    () => meta.unlockedParts, // picker shows only owned parts
  );

  // Between-run shop: buy persists + returns the new Meta; "To Garage" opens the picker.
  const shop = createShop(
    (id) => {
      const r = buy(meta, id);
      if (r.ok) {
        meta = r.meta;
        saveMeta(meta);
      }
      return meta;
    },
    () => select.show(),
  );

  select.show(); // first screen is the picker (new player can play immediately)

  const dt = 1 / 60;
  let realDt = dt;
  let offering = false; // whether the boon overlay is currently shown

  const loop = createLoop({
    dt,
    getTimeScale: () => juice.getTimeScale(),
    step: (scaledDt: number): void => {
      const r = run;
      if (!r) return; // on the select screen — sim paused

      // Game over → bank this run's coins into meta (once), then open the shop.
      if (r.phase === 'gameover' && input.restartPressed()) {
        meta = bankCoins(meta, r.coins);
        saveMeta(meta);
        run = null; // clear atomically so this branch can't double-bank
        offering = false;
        shop.show(meta);
        return;
      }

      // Surface / dismiss the boon overlay as the run enters/leaves 'choosing'.
      if (r.phase === 'choosing' && !offering) {
        offering = true;
        boonPick.show(r.offer, r.cleared, r.coins);
      } else if (r.phase !== 'choosing' && offering) {
        offering = false;
        boonPick.hide();
      }
      if (r.phase === 'choosing') return; // sim paused while picking

      const playerInput = input.getInput();
      const lock = input.launchPressed();
      const events: SimEvent[] = stepRun(r, playerInput, lock, scaledDt);
      juice.handle(events);
      sfx.handle(events);
      scene.notify(events); // erupt the spirit avatar on 'special'
    },
    render: (alpha: number): void => {
      scene.sync(run ? run.game : preview, alpha);
      juice.update(realDt);
      scene.render();
      hud.sync(run);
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
