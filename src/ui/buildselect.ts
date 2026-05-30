// src/ui/buildselect.ts
// Pre-run "assemble your beyblade" screen: pick one part per slot (Crest / Core /
// Tip), see a live stat readout, then launch. The Crest sets the top's type (and
// its spirit). Emits (type, build) to onLaunch. Injects its own DOM + styles.
import type { TopType } from '../sim/types';
import { PARTS, SPIRITS, type Build, type Part, type Slot } from '../sim/parts';

export interface BuildSelectApi {
  show(): void;
  hide(): void;
  dispose(): void;
}

const SLOTS: { slot: Slot; label: string; sub: string }[] = [
  { slot: 'crest', label: 'CREST', sub: 'type & blades' },
  { slot: 'core', label: 'CORE', sub: 'weight & stamina' },
  { slot: 'tip', label: 'TIP', sub: 'speed & grip' },
];

const TYPE_ACCENT: Record<TopType, string> = {
  attack: '#ff5a5a',
  defense: '#33aaff',
  stamina: '#5ad15a',
  balance: '#e8edff',
};

const partsFor = (slot: Slot): Part[] => Object.values(PARTS).filter((p) => p.slot === slot);

// A short human stat blurb for a part card.
function statBlurb(p: Part): string {
  if (p.slot === 'crest') return `${p.stats.type ?? 'balance'} type`;
  const s = p.stats;
  const bits: string[] = [];
  if (s.massMul) bits.push(`${s.massMul > 1 ? '+' : ''}${Math.round((s.massMul - 1) * 100)}% weight`);
  if (s.maxSpinMul) bits.push(`${s.maxSpinMul > 1 ? '+' : ''}${Math.round((s.maxSpinMul - 1) * 100)}% stamina`);
  if (s.speedMul) bits.push(`${s.speedMul > 1 ? '+' : ''}${Math.round((s.speedMul - 1) * 100)}% speed`);
  if (s.decayMul) bits.push(`${s.decayMul > 1 ? '+' : ''}${Math.round((s.decayMul - 1) * 100)}% drain`);
  if (s.ringoutRiskMul) bits.push(s.ringoutRiskMul > 1 ? 'risky' : 'stable');
  return bits.length ? bits.join(' · ') : 'balanced';
}

const STYLE = `
.sc-bs{position:fixed;inset:0;z-index:20;display:none;flex-direction:column;
  align-items:center;justify-content:center;gap:14px;overflow:auto;padding:24px;
  background:radial-gradient(circle at 50% 35%,rgba(20,28,60,.66),rgba(8,10,22,.94));
  font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;pointer-events:auto;}
.sc-bs.is-show{display:flex;}
.sc-bs__title{color:#eaf0ff;font-size:clamp(24px,4.5vw,40px);font-weight:900;letter-spacing:.06em;}
.sc-bs__row{display:flex;align-items:center;gap:12px;}
.sc-bs__slot{width:96px;text-align:right;color:#9aa6d6;}
.sc-bs__slot b{display:block;color:#eaf0ff;font-size:15px;letter-spacing:.1em;}
.sc-bs__slot span{font-size:11px;}
.sc-bs__cards{display:flex;gap:10px;flex-wrap:wrap;}
.sc-bs__card{width:150px;background:rgba(14,18,38,.92);border:2px solid rgba(255,255,255,.08);
  border-radius:12px;padding:10px 12px;cursor:pointer;transition:transform .1s,border-color .1s;text-align:left;}
.sc-bs__card:hover{transform:translateY(-3px);}
.sc-bs__card.is-sel{border-color:#ffd23d;box-shadow:0 0 12px rgba(255,210,61,.35);}
.sc-bs__card .nm{font-size:15px;font-weight:800;color:#eaf0ff;}
.sc-bs__card .bl{font-size:11px;color:#9aa6d6;margin-top:3px;}
.sc-bs__readout{display:flex;gap:18px;color:#cdd6ff;font-size:13px;font-weight:700;margin-top:4px;}
.sc-bs__readout b{color:#ffd23d;}
.sc-bs__spirit{font-size:13px;color:#b9a0ff;font-weight:700;}
.sc-bs__go{margin-top:8px;padding:12px 34px;border:0;border-radius:10px;cursor:pointer;
  background:linear-gradient(90deg,#1e6fff,#5ad1ff);color:#06122a;font-weight:900;font-size:16px;letter-spacing:.05em;}
.sc-bs__go:hover{filter:brightness(1.1);}
`;

export function createBuildSelect(onLaunch: (type: TopType, build: Build) => void): BuildSelectApi {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  // Default selection: attack crest + stock core + stock tip.
  const sel: Build = { crest: 'crest_attack', core: 'core_stock', tip: 'tip_stock' };

  const root = document.createElement('div');
  root.className = 'sc-bs';

  const rowsHtml = SLOTS.map(({ slot, label, sub }) => {
    const cards = partsFor(slot)
      .map((p) => {
        const accent = p.slot === 'crest' && p.stats.type ? TYPE_ACCENT[p.stats.type] : '#cdd6ff';
        const isSel = sel[slot] === p.id;
        return (
          `<div class="sc-bs__card${isSel ? ' is-sel' : ''}" data-slot="${slot}" data-id="${p.id}" ` +
          `style="border-top:3px solid ${accent}">` +
          `<div class="nm">${p.name}</div><div class="bl">${statBlurb(p)}</div></div>`
        );
      })
      .join('');
    return (
      `<div class="sc-bs__row"><div class="sc-bs__slot"><b>${label}</b><span>${sub}</span></div>` +
      `<div class="sc-bs__cards">${cards}</div></div>`
    );
  }).join('');

  root.innerHTML =
    `<div class="sc-bs__title">ASSEMBLE YOUR BEYBLADE</div>` +
    rowsHtml +
    `<div class="sc-bs__readout" id="sc-bs-readout"></div>` +
    `<div class="sc-bs__spirit" id="sc-bs-spirit"></div>` +
    `<button class="sc-bs__go">LAUNCH ▸</button>`;
  document.body.appendChild(root);

  const readout = root.querySelector<HTMLElement>('#sc-bs-readout')!;
  const spiritEl = root.querySelector<HTMLElement>('#sc-bs-spirit')!;

  const crestType = (): TopType => PARTS[sel.crest]?.stats.type ?? 'balance';

  function refresh(): void {
    // selection highlight
    root.querySelectorAll<HTMLElement>('.sc-bs__card').forEach((c) => {
      const slot = c.dataset.slot as Slot;
      c.classList.toggle('is-sel', sel[slot] === c.dataset.id);
    });
    // live stat readout (relative to a neutral 1.0 baseline)
    const core = PARTS[sel.core].stats;
    const tip = PARTS[sel.tip].stats;
    const pct = (v?: number) => `${v && v !== 1 ? (v > 1 ? '+' : '') + Math.round((v - 1) * 100) + '%' : '—'}`;
    readout.innerHTML =
      `Weight <b>${pct(core.massMul)}</b>` +
      `Stamina <b>${pct(core.maxSpinMul)}</b>` +
      `Speed <b>${pct(tip.speedMul)}</b>` +
      `Drain <b>${pct((core.decayMul ?? 1) * (tip.decayMul ?? 1))}</b>`;
    const sp = SPIRITS[crestType()];
    spiritEl.textContent = `Spirit: ${sp.name}`;
  }

  root.querySelectorAll<HTMLElement>('.sc-bs__card').forEach((card) => {
    card.addEventListener('click', () => {
      const slot = card.dataset.slot as Slot;
      sel[slot] = card.dataset.id!;
      refresh();
    });
  });

  let shown = false;
  root.querySelector<HTMLButtonElement>('.sc-bs__go')!.addEventListener('click', () => {
    if (!shown) return;
    hide();
    onLaunch(crestType(), { ...sel });
  });

  function show(): void {
    shown = true;
    root.classList.add('is-show');
    refresh();
  }
  function hide(): void {
    shown = false;
    root.classList.remove('is-show');
  }
  function dispose(): void {
    root.remove();
    style.remove();
  }

  return { show, hide, dispose };
}
