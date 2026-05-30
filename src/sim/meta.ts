// src/sim/meta.ts
// Meta-progression: a persistent coin balance + the set of unlocked part ids.
// The LOGIC is pure & unit-tested (defaultMeta/buy/owns/bankCoins/migrate/priceOf);
// only loadMeta/saveMeta touch localStorage, behind try/catch + availability guards.
import { PARTS, type Part } from './parts';

export interface Meta {
  coins: number; // banked, spendable balance
  unlockedParts: string[]; // owned part ids (always a superset of DEFAULT_OWNED)
}

// Free at start: the 4 crests (type identities) + the two "stock" parts. This is
// exactly the set every stockBuild(type) references, so any type is buildable
// from turn one. Buyable = the remaining parts (core_heavy/core_vortex/tip_flat/
// tip_ball today).
export const DEFAULT_OWNED: string[] = [
  'crest_attack',
  'crest_defense',
  'crest_stamina',
  'crest_balance',
  'core_stock',
  'tip_stock',
];

export const PRICES: Record<Part['rarity'], number> = {
  common: 40,
  rare: 90,
};

export function defaultMeta(): Meta {
  return { coins: 0, unlockedParts: [...DEFAULT_OWNED] };
}

export function priceOf(partId: string): number {
  const p = PARTS[partId];
  return p ? PRICES[p.rarity] : Infinity; // unknown id is unaffordable
}

export function owns(meta: Meta, partId: string): boolean {
  return meta.unlockedParts.includes(partId);
}

export type BuyResult =
  | { ok: true; meta: Meta }
  | { ok: false; meta: Meta; reason: 'owned' | 'unknown' | 'broke' };

// Pure: returns a NEW Meta (never mutates input). Idempotent for owned parts.
export function buy(meta: Meta, partId: string): BuyResult {
  if (!PARTS[partId]) return { ok: false, meta, reason: 'unknown' };
  if (meta.unlockedParts.includes(partId)) return { ok: false, meta, reason: 'owned' };
  const cost = priceOf(partId);
  if (meta.coins < cost) return { ok: false, meta, reason: 'broke' };
  return {
    ok: true,
    meta: { coins: meta.coins - cost, unlockedParts: [...meta.unlockedParts, partId] },
  };
}

// Pure: fold a finished run's coins into the banked balance.
export function bankCoins(meta: Meta, runCoins: number): Meta {
  return { ...meta, coins: meta.coins + Math.max(0, Math.floor(runCoins)) };
}

// Pure: coerce a (possibly old/garbage) persisted blob into a valid Meta —
// non-negative integer coins, only known part ids, and DEFAULT_OWNED always
// included. This is the schema-versioning seam.
export function migrate(p: Partial<Meta> | null | undefined): Meta {
  const coins =
    p && typeof p.coins === 'number' && p.coins >= 0 ? Math.floor(p.coins) : 0;
  const raw = p && Array.isArray(p.unlockedParts) ? p.unlockedParts : [];
  const valid = raw.filter((id): id is string => typeof id === 'string' && !!PARTS[id]);
  const set = new Set<string>([...DEFAULT_OWNED, ...valid]);
  return { coins, unlockedParts: [...set] };
}

// --- thin IO adapter (the ONLY impure code) ---------------------------------
const KEY = 'spinclash.meta.v1';

function hasStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export function loadMeta(): Meta {
  if (!hasStorage()) return defaultMeta();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultMeta();
    return migrate(JSON.parse(raw) as Partial<Meta>);
  } catch {
    return defaultMeta();
  }
}

export function saveMeta(meta: Meta): void {
  if (!hasStorage()) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(meta));
  } catch {
    /* ignore quota / disabled storage */
  }
}
