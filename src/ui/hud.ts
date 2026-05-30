// src/ui/hud.ts
// HUD overlay (spin bars + win/lose banner). Injects its own DOM + styles;
// never edits index.html. pointer-events:none so it can't block game input.
import type { GameState } from '../sim/types';

export interface HudApi {
  sync(state: GameState): void;
}

const STYLE = `
.sc-hud{position:fixed;inset:0;pointer-events:none;z-index:10;
  font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;}
.sc-bar{position:absolute;width:300px;max-width:40vw;}
.sc-bar--p{left:24px;bottom:24px;}
.sc-bar--e{right:24px;top:24px;}
.sc-bar__label{font-weight:800;font-size:13px;letter-spacing:.12em;
  color:#cdd6ff;margin-bottom:6px;text-transform:uppercase;
  text-shadow:0 2px 6px rgba(0,0,0,.6);}
.sc-bar--e .sc-bar__label{text-align:right;}
.sc-bar__track{height:18px;border-radius:10px;background:rgba(8,10,24,.6);
  box-shadow:inset 0 0 0 2px rgba(255,255,255,.1);overflow:hidden;}
.sc-bar__fill{height:100%;width:100%;border-radius:10px;
  transition:width .1s linear;}
.sc-bar--p .sc-bar__fill{background:linear-gradient(90deg,#1e6fff,#5ad1ff);}
.sc-bar--e .sc-bar__fill{background:linear-gradient(90deg,#ff9b3b,#ff5a5a);
  margin-left:auto;}
.sc-bar.is-wobble .sc-bar__fill{animation:sc-pulse .35s infinite;}
@keyframes sc-pulse{50%{filter:brightness(1.7) saturate(1.3);}}
.sc-banner{position:absolute;inset:0;display:none;align-items:center;
  justify-content:center;flex-direction:column;text-align:center;}
.sc-banner.is-show{display:flex;}
.sc-banner__title{font-size:clamp(40px,9vw,84px);font-weight:900;
  letter-spacing:.04em;text-shadow:0 8px 30px rgba(0,0,0,.75);}
.sc-banner__sub{margin-top:14px;font-size:20px;font-weight:700;
  color:#cdd6ff;opacity:.9;text-shadow:0 2px 8px rgba(0,0,0,.7);}
.sc-hud.is-win .sc-banner__title{color:#5ad1ff;}
.sc-hud.is-lose .sc-banner__title{color:#ff6b6b;}
`;

export function createHud(): HudApi {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.className = 'sc-hud';
  root.innerHTML = `
    <div class="sc-bar sc-bar--p" data-id="player">
      <div class="sc-bar__label">You</div>
      <div class="sc-bar__track"><div class="sc-bar__fill"></div></div>
    </div>
    <div class="sc-bar sc-bar--e" data-id="enemy">
      <div class="sc-bar__label">Enemy</div>
      <div class="sc-bar__track"><div class="sc-bar__fill"></div></div>
    </div>
    <div class="sc-banner">
      <div class="sc-banner__title"></div>
      <div class="sc-banner__sub">Press R to restart</div>
    </div>`;
  document.body.appendChild(root);

  const bars: Record<string, HTMLElement> = {};
  const fills: Record<string, HTMLElement> = {};
  root.querySelectorAll<HTMLElement>('.sc-bar').forEach((bar) => {
    const id = bar.dataset.id;
    if (!id) return;
    bars[id] = bar;
    fills[id] = bar.querySelector<HTMLElement>('.sc-bar__fill')!;
  });
  const banner = root.querySelector<HTMLElement>('.sc-banner')!;
  const title = root.querySelector<HTMLElement>('.sc-banner__title')!;

  function sync(state: GameState): void {
    for (const top of state.tops) {
      const fill = fills[top.id];
      const bar = bars[top.id];
      if (!fill || !bar) continue;
      const frac = top.maxSpin > 0 ? top.spin / top.maxSpin : 0;
      fill.style.width = `${(Math.max(0, Math.min(1, frac)) * 100).toFixed(1)}%`;
      bar.classList.toggle('is-wobble', top.state === 'wobbling');
    }

    if (state.status === 'won') {
      root.classList.add('is-win');
      root.classList.remove('is-lose');
      banner.classList.add('is-show');
      title.textContent = 'YOU WIN';
    } else if (state.status === 'lost') {
      root.classList.add('is-lose');
      root.classList.remove('is-win');
      banner.classList.add('is-show');
      title.textContent = 'DEFEATED';
    } else {
      root.classList.remove('is-win', 'is-lose');
      banner.classList.remove('is-show');
    }
  }

  return { sync };
}
