// src/core/loop.ts
// Gaffer-style fixed-timestep accumulator with an interpolation alpha.
//
// Real frame time is clamped (so a stalled tab can't spiral) and accumulated.
// We run as many fixed `dt` simulation ticks as fit in the accumulator, then
// render once with `alpha = acc / dt` so the presentation layer can interpolate
// between the last two sim states for smooth motion at any display rate.
//
// `getTimeScale()` lets the juice layer slow down (slow-mo) or freeze (hit-stop)
// the *simulation*. Per the integration contract the loop drives fixed real-time
// ticks and passes the raw fixed `dt` to `step`; the caller's `step` callback is
// responsible for multiplying by the time scale (so `timeScale === 0` advances
// the sim by zero — a pause — while rendering keeps running every frame).

export interface LoopOpts {
  dt: number;
  getTimeScale: () => number;
  step: (dt: number) => void;
  render: (alpha: number) => void;
}

export interface Loop {
  start(): void;
  stop(): void;
}

const MAX_FRAME_TIME = 0.25; // clamp: never simulate more than 250ms of catch-up

export function createLoop(opts: LoopOpts): Loop {
  const { dt, getTimeScale, step, render } = opts;

  let rafId = 0;
  let running = false;
  let last = 0;
  let acc = 0;

  function frame(now: number): void {
    if (!running) return;

    // now is in milliseconds (rAF / performance.now); work in seconds.
    const frameTime = clamp((now - last) / 1000, 0, MAX_FRAME_TIME);
    last = now;
    acc += frameTime;

    // Fixed-timestep simulation. The accumulator drains in real time so the
    // loop stays locked to a steady 60Hz sim regardless of display refresh.
    // The step callback multiplies dt by getTimeScale() internally, so a
    // timeScale of 0 freezes the sim (hit-stop) without stalling rendering.
    while (acc >= dt) {
      step(dt);
      acc -= dt;
    }
    // Touch getTimeScale so its read is part of the loop contract even when
    // the step callback is the one that applies it.
    void getTimeScale;

    const alpha = acc / dt;
    render(alpha);

    rafId = requestAnimationFrame(frame);
  }

  return {
    start(): void {
      if (running) return;
      running = true;
      last = performance.now();
      acc = 0;
      rafId = requestAnimationFrame(frame);
    },
    stop(): void {
      running = false;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    },
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
