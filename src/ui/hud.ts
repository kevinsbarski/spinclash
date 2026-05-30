// src/ui/hud.ts
// In-match HUD driven by MatchState: spin bars + special-charge meters, round
// score, the launch timing bar, and round/match result banners. Injects its own
// DOM + styles; pointer-events:none so it never blocks game input.
import type { MatchState, Top, TopType } from '../sim/types';

export interface HudApi {
  sync(match: MatchState | null): void;
}

const TYPE_LABEL: Record<TopType, string> = {
  attack: 'Attack',
  defense: 'Defense',
  stamina: 'Stamina',
  balance: 'Balance',
};

const STYLE = `
.sc-hud{position:fixed;inset:0;pointer-events:none;z-index:10;
  font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;}
.sc-hud.is-hidden{display:none;}

.sc-bar{position:absolute;width:300px;max-width:40vw;}
.sc-bar--p{left:24px;bottom:24px;}
.sc-bar--e{right:24px;top:24px;}
.sc-bar__label{font-weight:800;font-size:13px;letter-spacing:.1em;color:#cdd6ff;
  margin-bottom:6px;text-transform:uppercase;text-shadow:0 2px 6px rgba(0,0,0,.6);}
.sc-bar--e .sc-bar__label{text-align:right;}
.sc-bar__track{height:18px;border-radius:10px;background:rgba(8,10,24,.6);
  box-shadow:inset 0 0 0 2px rgba(255,255,255,.1);overflow:hidden;}
.sc-bar__fill{height:100%;width:100%;border-radius:10px;transition:width .1s linear;}
.sc-bar--p .sc-bar__fill{background:linear-gradient(90deg,#1e6fff,#5ad1ff);}
.sc-bar--e .sc-bar__fill{background:linear-gradient(90deg,#ff9b3b,#ff5a5a);margin-left:auto;}
.sc-bar.is-wobble .sc-bar__fill{animation:sc-pulse .35s infinite;}
@keyframes sc-pulse{50%{filter:brightness(1.7) saturate(1.3);}}

.sc-chg{height:7px;margin-top:5px;border-radius:5px;background:rgba(8,10,24,.55);overflow:hidden;}
.sc-chg__fill{height:100%;width:0%;border-radius:5px;background:linear-gradient(90deg,#ffe14d,#ffae00);}
.sc-bar--e .sc-chg__fill{margin-left:auto;}
.sc-chg.is-ready{box-shadow:0 0 12px #ffd23d;}
.sc-chg.is-ready .sc-chg__fill{animation:sc-pulse .5s infinite;}
.sc-ready{font-size:11px;font-weight:800;color:#ffd23d;letter-spacing:.08em;margin-top:3px;
  visibility:hidden;text-shadow:0 0 8px rgba(255,210,61,.7);}
.sc-bar--e .sc-ready{text-align:right;}
.sc-chg.is-ready ~ .sc-ready{visibility:visible;}

.sc-score{position:absolute;top:18px;left:50%;transform:translateX(-50%);
  display:flex;align-items:center;gap:14px;color:#eaf0ff;font-weight:800;
  text-shadow:0 2px 8px rgba(0,0,0,.6);}
.sc-score__round{font-size:13px;letter-spacing:.14em;color:#9aa6d6;text-transform:uppercase;}
.sc-pips{display:flex;gap:6px;}
.sc-pip{width:14px;height:14px;border-radius:50%;background:rgba(255,255,255,.16);}
.sc-pips--p .sc-pip.on{background:#5ad1ff;box-shadow:0 0 8px #5ad1ff;}
.sc-pips--e .sc-pip.on{background:#ff5a5a;box-shadow:0 0 8px #ff5a5a;}

.sc-launch{position:absolute;left:50%;bottom:90px;transform:translateX(-50%);
  width:min(420px,70vw);text-align:center;display:none;}
.sc-launch.is-show{display:block;}
.sc-launch__label{font-weight:900;font-size:18px;letter-spacing:.06em;color:#ffe14d;
  margin-bottom:8px;text-shadow:0 2px 10px rgba(0,0,0,.6);}
.sc-launch__track{position:relative;height:22px;border-radius:11px;background:rgba(8,10,24,.7);
  box-shadow:inset 0 0 0 2px rgba(255,255,255,.12);overflow:hidden;}
.sc-launch__sweet{position:absolute;top:0;bottom:0;left:82%;right:0;
  background:rgba(90,209,90,.35);border-left:2px solid #5ad15a;}
.sc-launch__marker{position:absolute;top:-3px;bottom:-3px;width:5px;border-radius:3px;
  background:#fff;box-shadow:0 0 10px #fff;left:0%;}

.sc-banner{position:absolute;inset:0;display:none;align-items:center;justify-content:center;
  flex-direction:column;text-align:center;}
.sc-banner.is-show{display:flex;}
.sc-banner__title{font-size:clamp(40px,9vw,84px);font-weight:900;letter-spacing:.04em;
  text-shadow:0 8px 30px rgba(0,0,0,.75);}
.sc-banner__sub{margin-top:14px;font-size:20px;font-weight:700;color:#cdd6ff;opacity:.9;
  text-shadow:0 2px 8px rgba(0,0,0,.7);}
.sc-hud.is-win .sc-banner__title{color:#5ad1ff;}
.sc-hud.is-lose .sc-banner__title{color:#ff6b6b;}
`;

function bar(side: 'p' | 'e', label: string): string {
  return (
    `<div class="sc-bar sc-bar--${side}">` +
    `<div class="sc-bar__label">${label}</div>` +
    `<div class="sc-bar__track"><div class="sc-bar__fill"></div></div>` +
    `<div class="sc-chg"><div class="sc-chg__fill"></div></div>` +
    `<div class="sc-ready">Spirit ready · E</div>` +
    `</div>`
  );
}

export function createHud(): HudApi {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.className = 'sc-hud is-hidden';
  root.innerHTML =
    bar('p', 'You') +
    bar('e', 'Enemy') +
    `<div class="sc-score">` +
    `<div class="sc-pips sc-pips--p"></div>` +
    `<div class="sc-score__round">Round 1</div>` +
    `<div class="sc-pips sc-pips--e"></div>` +
    `</div>` +
    `<div class="sc-launch"><div class="sc-launch__label">LAUNCH! Tap SPACE at the peak</div>` +
    `<div class="sc-launch__track"><div class="sc-launch__sweet"></div><div class="sc-launch__marker"></div></div></div>` +
    `<div class="sc-banner"><div class="sc-banner__title"></div><div class="sc-banner__sub"></div></div>`;
  document.body.appendChild(root);

  const q = <T extends HTMLElement>(sel: string): T => root.querySelector<T>(sel)!;
  const pBar = q('.sc-bar--p');
  const eBar = q('.sc-bar--e');
  const pFill = q<HTMLElement>('.sc-bar--p .sc-bar__fill');
  const eFill = q<HTMLElement>('.sc-bar--e .sc-bar__fill');
  const pChg = q('.sc-bar--p .sc-chg');
  const eChg = q('.sc-bar--e .sc-chg');
  const pChgFill = q<HTMLElement>('.sc-bar--p .sc-chg__fill');
  const eChgFill = q<HTMLElement>('.sc-bar--e .sc-chg__fill');
  const pLabel = q('.sc-bar--p .sc-bar__label');
  const eLabel = q('.sc-bar--e .sc-bar__label');
  const pPips = q('.sc-pips--p');
  const ePips = q('.sc-pips--e');
  const roundLabel = q('.sc-score__round');
  const launch = q('.sc-launch');
  const marker = q<HTMLElement>('.sc-launch__marker');
  const banner = q('.sc-banner');
  const bannerTitle = q('.sc-banner__title');
  const bannerSub = q('.sc-banner__sub');

  let pipsBuilt = -1;
  function buildPips(need: number): void {
    if (pipsBuilt === need) return;
    pipsBuilt = need;
    const make = (n: number): string => Array.from({ length: n }, () => `<div class="sc-pip"></div>`).join('');
    pPips.innerHTML = make(need);
    ePips.innerHTML = make(need);
  }
  function fillPips(container: HTMLElement, n: number): void {
    container.querySelectorAll('.sc-pip').forEach((pip, i) => pip.classList.toggle('on', i < n));
  }

  function syncTop(
    top: Top,
    fill: HTMLElement,
    barEl: HTMLElement,
    chg: HTMLElement,
    chgFill: HTMLElement,
    label: HTMLElement,
    name: string,
  ): void {
    const frac = top.maxSpin > 0 ? top.spin / top.maxSpin : 0;
    fill.style.width = `${(Math.max(0, Math.min(1, frac)) * 100).toFixed(1)}%`;
    barEl.classList.toggle('is-wobble', top.state === 'wobbling');
    chgFill.style.width = `${Math.max(0, Math.min(1, top.specialCharge)) * 100}%`;
    chg.classList.toggle('is-ready', top.specialCharge >= 1 && top.state !== 'dead');
    label.textContent = `${name} · ${TYPE_LABEL[top.type]}`;
  }

  function sync(match: MatchState | null): void {
    if (!match) {
      root.classList.add('is-hidden');
      return;
    }
    root.classList.remove('is-hidden');

    const player = match.game.tops.find((t) => t.id === 'player')!;
    const enemy = match.game.tops.find((t) => t.id === 'enemy')!;
    syncTop(player, pFill, pBar, pChg, pChgFill, pLabel, 'You');
    syncTop(enemy, eFill, eBar, eChg, eChgFill, eLabel, 'Enemy');

    buildPips(match.winsNeeded);
    fillPips(pPips, match.score.player);
    fillPips(ePips, match.score.enemy);
    roundLabel.textContent = `Round ${match.round}`;

    // Launch bar
    if (match.phase === 'launch') {
      launch.classList.add('is-show');
      marker.style.left = `${match.launch.power * 100}%`;
    } else {
      launch.classList.remove('is-show');
    }

    // Banners
    root.classList.remove('is-win', 'is-lose');
    if (match.phase === 'matchOver') {
      banner.classList.add('is-show');
      const win = match.matchWinner === 'player';
      root.classList.add(win ? 'is-win' : 'is-lose');
      bannerTitle.textContent = win ? 'VICTORY' : 'DEFEATED';
      bannerSub.textContent = 'Press R for a new match';
    } else if (match.phase === 'roundOver') {
      banner.classList.add('is-show');
      const win = match.roundWinner === 'player';
      root.classList.add(win ? 'is-win' : 'is-lose');
      bannerTitle.textContent = win ? 'ROUND WON' : 'ROUND LOST';
      bannerSub.textContent = `You ${match.score.player} — ${match.score.enemy} Enemy`;
    } else {
      banner.classList.remove('is-show');
    }
  }

  return { sync };
}
