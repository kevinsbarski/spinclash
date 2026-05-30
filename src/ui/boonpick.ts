// src/ui/boonpick.ts
// Pick-1-of-3 boon screen shown between fights. Injects its own DOM + styles,
// captures click + 1/2/3 + S(skip) while shown, and calls onPick(index|-1).
import type { Boon, BoonKind } from '../sim/boons';

export interface BoonPickApi {
  show(offer: Boon[], fightCleared: number, coins: number): void;
  hide(): void;
  dispose(): void;
}

const KIND_COLOR: Record<BoonKind, string> = {
  stat: '#5ad1ff',
  tradeoff: '#ffae3b',
  effect: '#b97bff',
};
const KIND_LABEL: Record<BoonKind, string> = {
  stat: 'STAT',
  tradeoff: 'TRADE-OFF',
  effect: 'EFFECT',
};

const STYLE = `
.sc-boon{position:fixed;inset:0;z-index:25;display:none;flex-direction:column;
  align-items:center;justify-content:center;gap:22px;pointer-events:auto;
  background:radial-gradient(circle at 50% 35%,rgba(24,30,64,.7),rgba(7,9,20,.94));
  font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;}
.sc-boon.is-show{display:flex;}
.sc-boon__head{text-align:center;}
.sc-boon__title{color:#eaf0ff;font-size:clamp(26px,4.5vw,42px);font-weight:900;letter-spacing:.05em;}
.sc-boon__sub{color:#9aa6d6;font-size:15px;margin-top:6px;}
.sc-boon__cards{display:flex;gap:18px;flex-wrap:wrap;justify-content:center;max-width:min(94vw,860px);}
.sc-boon__card{width:230px;min-height:150px;background:rgba(14,18,38,.94);
  border:2px solid rgba(255,255,255,.08);border-radius:16px;padding:18px;cursor:pointer;
  transition:transform .12s,box-shadow .12s;display:flex;flex-direction:column;gap:10px;}
.sc-boon__card:hover{transform:translateY(-6px);box-shadow:0 12px 30px rgba(0,0,0,.4);}
.sc-boon__kind{font-size:11px;font-weight:800;letter-spacing:.12em;align-self:flex-start;
  padding:3px 8px;border-radius:6px;background:rgba(255,255,255,.07);}
.sc-boon__num{font-size:12px;color:#7e8ac0;font-weight:800;}
.sc-boon__name{font-size:22px;font-weight:900;}
.sc-boon__desc{font-size:14px;line-height:1.45;color:#c8d0ee;flex:1;}
.sc-boon__skip{margin-top:4px;padding:10px 22px;border-radius:10px;cursor:pointer;
  background:rgba(255,255,255,.08);color:#cdd6ff;font-weight:800;font-size:14px;border:0;
  pointer-events:auto;}
.sc-boon__skip:hover{background:rgba(255,255,255,.16);}
`;

export function createBoonPick(onPick: (index: number) => void): BoonPickApi {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.className = 'sc-boon';
  root.innerHTML =
    `<div class="sc-boon__head">` +
    `<div class="sc-boon__title">CHOOSE A BOON</div>` +
    `<div class="sc-boon__sub"></div>` +
    `</div>` +
    `<div class="sc-boon__cards"></div>` +
    `<button class="sc-boon__skip">Skip for coins (S)</button>`;
  document.body.appendChild(root);

  const cards = root.querySelector<HTMLElement>('.sc-boon__cards')!;
  const sub = root.querySelector<HTMLElement>('.sc-boon__sub')!;
  const skip = root.querySelector<HTMLButtonElement>('.sc-boon__skip')!;

  let shown = false;

  const choose = (i: number): void => {
    if (!shown) return;
    hide();
    onPick(i);
  };

  skip.addEventListener('click', () => choose(-1));

  const onKey = (e: KeyboardEvent): void => {
    if (!shown) return;
    if (e.code === 'Digit1') choose(0);
    else if (e.code === 'Digit2') choose(1);
    else if (e.code === 'Digit3') choose(2);
    else if (e.code === 'KeyS') choose(-1);
  };
  window.addEventListener('keydown', onKey);

  function show(offer: Boon[], fightCleared: number, coins: number): void {
    shown = true;
    sub.textContent = `Fight ${fightCleared} cleared · ${coins} coins`;
    cards.innerHTML = offer
      .map((b, i) => {
        const c = KIND_COLOR[b.kind];
        return (
          `<div class="sc-boon__card" data-i="${i}" style="border-top:4px solid ${c}">` +
          `<span class="sc-boon__kind" style="color:${c}">${KIND_LABEL[b.kind]}</span>` +
          `<div class="sc-boon__num">${i + 1}</div>` +
          `<div class="sc-boon__name" style="color:${c}">${b.name}</div>` +
          `<div class="sc-boon__desc">${b.desc}</div>` +
          `</div>`
        );
      })
      .join('');
    cards.querySelectorAll<HTMLElement>('.sc-boon__card').forEach((card) => {
      card.addEventListener('click', () => choose(Number(card.dataset.i)));
    });
    root.classList.add('is-show');
  }
  function hide(): void {
    shown = false;
    root.classList.remove('is-show');
  }
  function dispose(): void {
    window.removeEventListener('keydown', onKey);
    root.remove();
    style.remove();
  }

  return { show, hide, dispose };
}
