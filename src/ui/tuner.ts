// src/ui/tuner.ts
// Live balance-tuning panel. Sliders mutate TUNING fields at runtime (the sim
// reads them per tick, so changes apply instantly). Values persist to
// localStorage and an "Export" button copies the tuned subset to the clipboard
// so we can bake the final numbers into types.ts. Toggle with the ` (backtick) key.
import { TUNING } from '../sim/types';

const LS_KEY = 'spinclash.tuning.v1';

type Field = { key: keyof typeof TUNING; label: string; min: number; max: number; step: number };

// The combat-feel knobs worth dialing. (maxSpin is left fixed at 100.)
const FIELDS: Field[] = [
  { key: 'spinDrainScale', label: 'Spin drain / hit', min: 0.1, max: 2, step: 0.05 },
  { key: 'spinDecayPerSec', label: 'Passive drain /s', min: 0, max: 5, step: 0.1 },
  { key: 'dashSpinCost', label: 'Dash spin cost', min: 0, max: 25, step: 1 },
  { key: 'dashCooldown', label: 'Dash cooldown (s)', min: 0.2, max: 3, step: 0.1 },
  { key: 'dashImpulse', label: 'Dash power', min: 4, max: 22, step: 0.5 },
  { key: 'bowlPull', label: 'Bowl pull (↑ = safer)', min: 0, max: 6, step: 0.1 },
  { key: 'maxSpeed', label: 'Move speed', min: 3, max: 14, step: 0.5 },
  { key: 'accel', label: 'Move accel', min: 4, max: 40, step: 1 },
  { key: 'knockbackScale', label: 'Knockback', min: 0.2, max: 3, step: 0.05 },
  { key: 'restitution', label: 'Bounciness', min: 0, max: 1, step: 0.05 },
  { key: 'specialSpinDamage', label: 'Special damage', min: 0, max: 60, step: 2 },
];

const STYLE = `
.sc-tuner{position:fixed;top:0;right:0;z-index:40;width:300px;max-height:100vh;overflow-y:auto;
  background:rgba(8,10,22,.94);border-left:2px solid rgba(120,140,255,.25);
  font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#dfe6ff;padding:12px 14px;
  pointer-events:auto;display:none;backdrop-filter:blur(4px);}
.sc-tuner.is-show{display:block;}
.sc-tuner h3{margin:0 0 4px;font-size:14px;letter-spacing:.06em;color:#9ab0ff;}
.sc-tuner__hint{font-size:11px;color:#76809f;margin-bottom:10px;}
.sc-tuner__row{margin:9px 0;}
.sc-tuner__row label{display:flex;justify-content:space-between;font-size:11px;margin-bottom:3px;}
.sc-tuner__row label b{color:#ffd23d;font-weight:700;}
.sc-tuner input[type=range]{width:100%;accent-color:#5ad1ff;}
.sc-tuner__ai{margin:12px 0;padding:8px;border:1px solid rgba(120,140,255,.2);border-radius:8px;}
.sc-tuner__ai label.cb{display:flex;gap:8px;align-items:center;font-size:12px;margin-bottom:8px;}
.sc-tuner__btns{display:flex;gap:8px;margin-top:12px;}
.sc-tuner button{flex:1;padding:8px;border:0;border-radius:7px;cursor:pointer;font-weight:700;font-size:12px;
  background:#26408f;color:#eaf0ff;}
.sc-tuner button.warn{background:#5a2638;}
.sc-tuner button:hover{filter:brightness(1.2);}
.sc-tuner__msg{font-size:11px;color:#5ad15a;min-height:14px;margin-top:6px;}
`;

export interface TunerApi {
  toggle(): void;
  dispose(): void;
}

function loadSaved(): void {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as Record<string, number>;
    for (const k of Object.keys(saved)) {
      if (k in TUNING) (TUNING as Record<string, number>)[k] = saved[k];
    }
  } catch {
    /* ignore malformed saved tuning */
  }
}

function save(): void {
  const out: Record<string, number> = {};
  for (const f of FIELDS) out[f.key as string] = TUNING[f.key];
  out.aiSkillOverride = TUNING.aiSkillOverride;
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(out));
  } catch {
    /* ignore quota / disabled storage */
  }
}

export function createTuner(): TunerApi {
  loadSaved();

  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.className = 'sc-tuner';

  const sliderRows = FIELDS.map(
    (f) =>
      `<div class="sc-tuner__row" data-key="${String(f.key)}">` +
      `<label>${f.label} <b class="val">${TUNING[f.key]}</b></label>` +
      `<input type="range" min="${f.min}" max="${f.max}" step="${f.step}" value="${TUNING[f.key]}" />` +
      `</div>`,
  ).join('');

  const ramp = TUNING.aiSkillOverride < 0;
  root.innerHTML =
    `<h3>⚙ TUNING</h3>` +
    `<div class="sc-tuner__hint">Backtick (\`) toggles · changes apply live</div>` +
    `<div class="sc-tuner__ai">` +
    `<label class="cb"><input type="checkbox" class="ramp" ${ramp ? 'checked' : ''}/> AI auto-ramp (per fight)</label>` +
    `<div class="sc-tuner__row"><label>AI skill (manual) <b class="aival">${ramp ? '—' : TUNING.aiSkillOverride.toFixed(2)}</b></label>` +
    `<input type="range" class="aiskill" min="0" max="1" step="0.05" value="${ramp ? 0.3 : TUNING.aiSkillOverride}" /></div>` +
    `</div>` +
    sliderRows +
    `<div class="sc-tuner__btns">` +
    `<button class="export">Export</button>` +
    `<button class="reset warn">Reset</button>` +
    `</div>` +
    `<div class="sc-tuner__msg"></div>`;
  document.body.appendChild(root);

  const msg = root.querySelector<HTMLElement>('.sc-tuner__msg')!;
  const flash = (t: string): void => {
    msg.textContent = t;
    window.setTimeout(() => { if (msg.textContent === t) msg.textContent = ''; }, 2500);
  };

  // Wire combat sliders.
  root.querySelectorAll<HTMLElement>('.sc-tuner__row[data-key]').forEach((row) => {
    const key = row.dataset.key as keyof typeof TUNING;
    const input = row.querySelector<HTMLInputElement>('input')!;
    const val = row.querySelector<HTMLElement>('.val')!;
    input.addEventListener('input', () => {
      const n = Number(input.value);
      (TUNING as Record<string, number>)[key as string] = n;
      val.textContent = String(n);
      save();
    });
  });

  // AI controls.
  const rampCb = root.querySelector<HTMLInputElement>('.ramp')!;
  const aiSlider = root.querySelector<HTMLInputElement>('.aiskill')!;
  const aiVal = root.querySelector<HTMLElement>('.aival')!;
  const applyAi = (): void => {
    if (rampCb.checked) {
      TUNING.aiSkillOverride = -1;
      aiVal.textContent = '—';
    } else {
      TUNING.aiSkillOverride = Number(aiSlider.value);
      aiVal.textContent = TUNING.aiSkillOverride.toFixed(2);
    }
    save();
  };
  rampCb.addEventListener('change', applyAi);
  aiSlider.addEventListener('input', () => { rampCb.checked = false; applyAi(); });

  // Export: copy the tuned subset as a pasteable JSON blob.
  root.querySelector<HTMLButtonElement>('.export')!.addEventListener('click', () => {
    const out: Record<string, number> = {};
    for (const f of FIELDS) out[f.key as string] = TUNING[f.key];
    out.aiSkillOverride = TUNING.aiSkillOverride;
    const json = JSON.stringify(out, null, 2);
    if (navigator.clipboard) {
      navigator.clipboard.writeText(json).then(
        () => flash('Copied to clipboard ✓'),
        () => flash('Copy failed — see console'),
      );
    } else {
      flash('see console');
    }
    // eslint-disable-next-line no-console
    console.log('[SpinClash tuning]\n' + json);
  });

  // Reset: clear saved overrides (reload restores code defaults).
  root.querySelector<HTMLButtonElement>('.reset')!.addEventListener('click', () => {
    try { localStorage.removeItem(LS_KEY); } catch { /* ignore */ }
    flash('Cleared — reload to restore defaults');
  });

  function toggle(): void {
    root.classList.toggle('is-show');
  }

  // Self-registered toggle on the backtick key.
  const onKey = (e: KeyboardEvent): void => {
    if (e.code === 'Backquote') {
      e.preventDefault();
      toggle();
    }
  };
  window.addEventListener('keydown', onKey);

  function dispose(): void {
    window.removeEventListener('keydown', onKey);
    root.remove();
    style.remove();
  }

  return { toggle, dispose };
}
