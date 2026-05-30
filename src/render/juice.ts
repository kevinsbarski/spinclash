// src/render/juice.ts
import type { SimEvent } from '../sim/types';
import type { SceneApi } from './scene';

export interface JuiceApi {
  handle(events: SimEvent[]): void;
  update(realDt: number): void;
  getTimeScale(): number;
}

// TODO(phase): hit-stop+slowmo (timeScale), trauma shake (camera), sparks,
// white-flash/squash on meshFor() at impacts.
export function createJuice(_sceneApi: SceneApi): JuiceApi {
  return {
    handle(_events: SimEvent[]): void {
      // no-op
    },
    update(_realDt: number): void {
      // no-op
    },
    getTimeScale(): number {
      return 1;
    },
  };
}
