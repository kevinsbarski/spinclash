// src/core/input.ts
// Per-frame keyboard input. Handlers ONLY flip booleans in a key-state map;
// movement is computed when getInput() is read each frame (the responsiveness fix).

import type { InputState, Vec2 } from '../sim/types';

export interface InputApi {
  getInput(): InputState;
  restartPressed(): boolean;
  launchPressed(): boolean; // edge-triggered Space, used to lock the launch meter
  dispose(): void;
}

// e.code values we care about, grouped by intent.
const UP_KEYS = ['KeyW', 'ArrowUp'];
const DOWN_KEYS = ['KeyS', 'ArrowDown'];
const LEFT_KEYS = ['KeyA', 'ArrowLeft'];
const RIGHT_KEYS = ['KeyD', 'ArrowRight'];
const DASH_KEYS = ['Space'];
const SHIELD_KEYS = ['ShiftLeft', 'ShiftRight'];
const SPECIAL_KEYS = ['KeyE'];
const RESTART_KEYS = ['KeyR'];

export function createInput(): InputApi {
  // keydown/keyup flip these booleans ONLY — never compute movement here.
  const down = new Map<string, boolean>();

  // Restart + launch-lock are edge-triggered: latched on keydown, consumed on read.
  let restartLatched = false;
  let launchLatched = false;

  const isAny = (keys: readonly string[]): boolean => keys.some((k) => down.get(k) === true);

  const onKeyDown = (e: KeyboardEvent): void => {
    down.set(e.code, true);
    if (RESTART_KEYS.includes(e.code)) restartLatched = true;
    if (DASH_KEYS.includes(e.code)) launchLatched = true;
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    down.set(e.code, false);
  };

  // Window losing focus / tab hidden: clear everything so no key gets stuck.
  const clearAll = (): void => {
    down.clear();
  };

  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') clearAll();
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clearAll);
  document.addEventListener('visibilitychange', onVisibilityChange);

  return {
    getInput(): InputState {
      // W/Up = -y, S/Down = +y, A/Left = -x, D/Right = +x (gameplay XY plane).
      let x = 0;
      let y = 0;
      if (isAny(LEFT_KEYS)) x -= 1;
      if (isAny(RIGHT_KEYS)) x += 1;
      if (isAny(UP_KEYS)) y -= 1;
      if (isAny(DOWN_KEYS)) y += 1;

      // Normalize so diagonals aren't faster; magnitude stays in 0..1.
      const len = Math.hypot(x, y);
      const move: Vec2 = len > 0 ? { x: x / len, y: y / len } : { x: 0, y: 0 };

      return {
        move,
        dash: isAny(DASH_KEYS),
        shield: isAny(SHIELD_KEYS),
        special: isAny(SPECIAL_KEYS),
      };
    },

    restartPressed(): boolean {
      const pressed = restartLatched;
      restartLatched = false;
      return pressed;
    },

    launchPressed(): boolean {
      const pressed = launchLatched;
      launchLatched = false;
      return pressed;
    },

    dispose(): void {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearAll);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      down.clear();
    },
  };
}
