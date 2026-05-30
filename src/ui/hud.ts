// src/ui/hud.ts
import type { GameState } from '../sim/types';

export interface HudApi {
  sync(state: GameState): void;
}

// TODO(phase): inject own DOM overlay (spin bars per top, WIN/LOSE banner, "press R");
// DO NOT edit index.html.
export function createHud(): HudApi {
  return {
    sync(_state: GameState): void {
      // no-op
    },
  };
}
