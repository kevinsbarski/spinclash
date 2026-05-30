// src/ui/typeselect.ts
// Pre-match "choose your top" screen. Injects its own DOM + styles, captures
// pointer + 1-4 key input while shown, and calls onChoose(type) when picked.
import type { TopType } from '../sim/types';

export interface TypeSelectApi {
  show(): void;
  hide(): void;
  dispose(): void;
}

interface Card {
  type: TopType;
  name: string;
  blurb: string;
  accent: string;
}

const CARDS: Card[] = [
  { type: 'attack', name: 'Attack', blurb: 'Hits hardest, drains fast. Beats Stamina.', accent: '#ff5a5a' },
  { type: 'defense', name: 'Defense', blurb: 'Tanky, hard to knock out. Beats Attack.', accent: '#33aaff' },
  { type: 'stamina', name: 'Stamina', blurb: 'Outlasts everyone. Beats Defense.', accent: '#5ad15a' },
  { type: 'balance', name: 'Balance', blurb: 'All-rounder — no weakness, no edge.', accent: '#cdd6ff' },
];

const STYLE = `
.sc-select{position:fixed;inset:0;z-index:20;display:none;flex-direction:column;
  align-items:center;justify-content:center;gap:28px;
  background:radial-gradient(circle at 50% 40%,rgba(20,28,60,.6),rgba(8,10,22,.92));
  font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;pointer-events:auto;}
.sc-select.is-show{display:flex;}
.sc-select__title{color:#eaf0ff;font-size:clamp(28px,5vw,46px);font-weight:900;
  letter-spacing:.06em;text-shadow:0 6px 24px rgba(0,0,0,.6);}
.sc-select__hint{color:#9aa6d6;font-size:15px;margin-top:-16px;}
.sc-select__cards{display:flex;gap:18px;flex-wrap:wrap;justify-content:center;max-width:min(92vw,920px);}
.sc-card{width:200px;background:rgba(14,18,38,.92);border:2px solid rgba(255,255,255,.08);
  border-radius:16px;padding:20px 18px;cursor:pointer;transition:transform .12s,border-color .12s,box-shadow .12s;
  text-align:left;}
.sc-card:hover{transform:translateY(-6px);}
.sc-card__key{font-size:13px;font-weight:800;color:#7e8ac0;}
.sc-card__name{font-size:24px;font-weight:900;margin:6px 0 8px;}
.sc-card__blurb{font-size:14px;line-height:1.4;color:#c2cae8;}
`;

export function createTypeSelect(onChoose: (t: TopType) => void): TypeSelectApi {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.className = 'sc-select';
  root.innerHTML =
    `<div class="sc-select__title">CHOOSE YOUR TOP</div>` +
    `<div class="sc-select__hint">Click a top or press 1–4 · ATTACK ▸ STAMINA ▸ DEFENSE ▸ ATTACK</div>` +
    `<div class="sc-select__cards">` +
    CARDS.map(
      (c, i) =>
        `<div class="sc-card" data-type="${c.type}" style="border-top:4px solid ${c.accent}">` +
        `<div class="sc-card__key">${i + 1}</div>` +
        `<div class="sc-card__name" style="color:${c.accent}">${c.name}</div>` +
        `<div class="sc-card__blurb">${c.blurb}</div>` +
        `</div>`,
    ).join('') +
    `</div>`;
  document.body.appendChild(root);

  let shown = false;

  const pick = (t: TopType): void => {
    if (!shown) return;
    hide();
    onChoose(t);
  };

  root.querySelectorAll<HTMLElement>('.sc-card').forEach((card) => {
    card.addEventListener('click', () => pick(card.dataset.type as TopType));
  });

  const onKey = (e: KeyboardEvent): void => {
    if (!shown) return;
    const idx = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
    if (idx >= 0) pick(CARDS[idx].type);
  };
  window.addEventListener('keydown', onKey);

  function show(): void {
    shown = true;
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
