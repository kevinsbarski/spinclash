// src/ui/shop.ts
// Between-run parts shop overlay (mirrors boonpick.ts: injects its own DOM +
// styles, show/hide/dispose, pointer-events). Lists every non-default part with
// its price/lock state; buying calls onBuy(id) (which persists + returns the new
// Meta) and re-renders. "TO GARAGE ▸" calls onDone() to open the build picker.
import { PARTS, type Part } from '../sim/parts';
import { DEFAULT_OWNED, priceOf, owns, type Meta } from '../sim/meta';

export interface ShopApi {
  show(meta: Meta): void;
  hide(): void;
  dispose(): void;
}

const SLOT_LABEL: Record<Part['slot'], string> = { crest: 'Crest', core: 'Core', tip: 'Tip' };
const RARITY_COLOR: Record<Part['rarity'], string> = { common: '#9aa6d6', rare: '#ffae3b' };

// Buyable = everything not in the free default set.
const BUYABLE: Part[] = Object.values(PARTS).filter((p) => !DEFAULT_OWNED.includes(p.id));

const STYLE = `
.sc-shop{position:fixed;inset:0;z-index:24;display:none;flex-direction:column;
  align-items:center;justify-content:center;gap:18px;pointer-events:auto;padding:24px;overflow:auto;
  background:radial-gradient(circle at 50% 35%,rgba(24,30,64,.72),rgba(7,9,20,.95));
  font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;}
.sc-shop.is-show{display:flex;}
.sc-shop__title{color:#eaf0ff;font-size:clamp(26px,4.5vw,42px);font-weight:900;letter-spacing:.05em;}
.sc-shop__coins{color:#ffd23d;font-size:18px;font-weight:800;}
.sc-shop__cards{display:flex;gap:14px;flex-wrap:wrap;justify-content:center;max-width:min(94vw,900px);}
.sc-shop__card{width:200px;background:rgba(14,18,38,.94);border:2px solid rgba(255,255,255,.08);
  border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:8px;text-align:left;}
.sc-shop__slot{font-size:11px;font-weight:800;letter-spacing:.12em;color:#7e8ac0;}
.sc-shop__name{font-size:19px;font-weight:900;color:#eaf0ff;}
.sc-shop__rarity{font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;}
.sc-shop__buy{margin-top:4px;padding:9px;border:0;border-radius:9px;font-weight:800;font-size:14px;cursor:pointer;
  background:linear-gradient(90deg,#1e6fff,#5ad1ff);color:#06122a;}
.sc-shop__buy:hover{filter:brightness(1.1);}
.sc-shop__buy:disabled{background:rgba(255,255,255,.08);color:#7e8ac0;cursor:default;filter:none;}
.sc-shop__owned{margin-top:4px;padding:9px;text-align:center;border-radius:9px;font-weight:800;font-size:13px;
  background:rgba(90,209,90,.15);color:#5ad15a;}
.sc-shop__go{margin-top:10px;padding:12px 34px;border:0;border-radius:10px;cursor:pointer;
  background:rgba(255,255,255,.12);color:#eaf0ff;font-weight:900;font-size:16px;letter-spacing:.05em;}
.sc-shop__go:hover{background:rgba(255,255,255,.2);}
`;

export function createShop(onBuy: (id: string) => Meta, onDone: () => void): ShopApi {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.className = 'sc-shop';
  root.innerHTML =
    `<div class="sc-shop__title">PARTS SHOP</div>` +
    `<div class="sc-shop__coins"></div>` +
    `<div class="sc-shop__cards"></div>` +
    `<button class="sc-shop__go">TO GARAGE ▸</button>`;
  document.body.appendChild(root);

  const coinsEl = root.querySelector<HTMLElement>('.sc-shop__coins')!;
  const cardsEl = root.querySelector<HTMLElement>('.sc-shop__cards')!;
  let shown = false;
  let cur: Meta | null = null;

  function render(meta: Meta): void {
    cur = meta;
    coinsEl.textContent = `${meta.coins} coins`;
    cardsEl.innerHTML = BUYABLE.map((p) => {
      const price = priceOf(p.id);
      const isOwned = owns(meta, p.id);
      const canAfford = meta.coins >= price;
      const action = isOwned
        ? `<div class="sc-shop__owned">OWNED</div>`
        : `<button class="sc-shop__buy" data-id="${p.id}"${canAfford ? '' : ' disabled'}>` +
          `${canAfford ? `Buy · ${price}` : `${price} coins`}</button>`;
      return (
        `<div class="sc-shop__card">` +
        `<span class="sc-shop__slot">${SLOT_LABEL[p.slot]}</span>` +
        `<span class="sc-shop__name">${p.name}</span>` +
        `<span class="sc-shop__rarity" style="color:${RARITY_COLOR[p.rarity]}">${p.rarity}</span>` +
        action +
        `</div>`
      );
    }).join('');

    cardsEl.querySelectorAll<HTMLButtonElement>('.sc-shop__buy').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!shown || btn.disabled) return;
        const updated = onBuy(btn.dataset.id!); // persists + returns new Meta
        render(updated); // re-render lock/affordability states
      });
    });
  }

  root.querySelector<HTMLButtonElement>('.sc-shop__go')!.addEventListener('click', () => {
    if (!shown) return;
    hide();
    onDone();
  });

  function show(meta: Meta): void {
    shown = true;
    render(meta);
    root.classList.add('is-show');
  }
  function hide(): void {
    shown = false;
    root.classList.remove('is-show');
  }
  function dispose(): void {
    root.remove();
    style.remove();
  }

  void cur; // retained for potential future re-render hooks
  return { show, hide, dispose };
}
