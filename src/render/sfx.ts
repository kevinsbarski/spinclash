// src/render/sfx.ts
import type { SimEvent } from '../sim/types';

export interface SfxApi {
  handle(events: SimEvent[]): void;
}

// TODO(phase): WebAudio pitched impact/dash/ko; volume from event.strength;
// lazy-init AudioContext on first user gesture.
export function createSfx(): SfxApi {
  return {
    handle(_events: SimEvent[]): void {
      // no-op
    },
  };
}
