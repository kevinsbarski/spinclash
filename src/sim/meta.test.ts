import { describe, it, expect } from 'vitest';
import {
  defaultMeta,
  DEFAULT_OWNED,
  buy,
  owns,
  bankCoins,
  migrate,
  priceOf,
  PRICES,
} from './meta';

describe('defaultMeta', () => {
  it('owns exactly the default set with zero coins', () => {
    const m = defaultMeta();
    expect(m.coins).toBe(0);
    expect([...m.unlockedParts].sort()).toEqual([...DEFAULT_OWNED].sort());
  });

  it('can assemble a legal stock build for every type from defaults', () => {
    const m = defaultMeta();
    for (const t of ['attack', 'defense', 'stamina', 'balance']) {
      expect(owns(m, `crest_${t}`)).toBe(true);
    }
    expect(owns(m, 'core_stock')).toBe(true);
    expect(owns(m, 'tip_stock')).toBe(true);
  });
});

describe('priceOf', () => {
  it('prices by rarity and treats unknown ids as unaffordable', () => {
    expect(priceOf('core_heavy')).toBe(PRICES.common);
    expect(priceOf('core_vortex')).toBe(PRICES.rare);
    expect(priceOf('nope')).toBe(Infinity);
  });
});

describe('buy (pure)', () => {
  it('deducts coins and adds the part on success', () => {
    const m = { coins: 100, unlockedParts: [...DEFAULT_OWNED] };
    const r = buy(m, 'core_heavy');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.meta.coins).toBe(100 - PRICES.common);
      expect(owns(r.meta, 'core_heavy')).toBe(true);
    }
    // input untouched (pure)
    expect(m.coins).toBe(100);
    expect(owns(m, 'core_heavy')).toBe(false);
  });

  it('rejects an already-owned part', () => {
    const m = { coins: 100, unlockedParts: [...DEFAULT_OWNED] };
    const r = buy(m, 'core_stock');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('owned');
  });

  it('rejects when broke', () => {
    const m = { coins: 5, unlockedParts: [...DEFAULT_OWNED] };
    const r = buy(m, 'core_heavy');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('broke');
  });

  it('rejects an unknown part id', () => {
    const m = { coins: 999, unlockedParts: [...DEFAULT_OWNED] };
    const r = buy(m, 'core_lol');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('unknown');
  });
});

describe('bankCoins (pure)', () => {
  it('adds floored non-negative run coins to the balance', () => {
    expect(bankCoins({ coins: 10, unlockedParts: [] }, 35.9).coins).toBe(45);
    expect(bankCoins({ coins: 10, unlockedParts: [] }, -5).coins).toBe(10);
  });
});

describe('migrate (pure)', () => {
  it('always forces DEFAULT_OWNED to be present', () => {
    const m = migrate({ coins: 50, unlockedParts: ['core_heavy'] });
    for (const id of DEFAULT_OWNED) expect(m.unlockedParts).toContain(id);
    expect(m.unlockedParts).toContain('core_heavy');
  });

  it('drops unknown ids, dedupes, and coerces junk coins to 0', () => {
    const m = migrate({ coins: -7 as unknown as number, unlockedParts: ['bogus', 'core_stock', 'core_stock'] });
    expect(m.coins).toBe(0);
    expect(m.unlockedParts).not.toContain('bogus');
    expect(m.unlockedParts.filter((x) => x === 'core_stock')).toHaveLength(1);
  });

  it('handles null/empty input', () => {
    const m = migrate(null);
    expect(m.coins).toBe(0);
    expect([...m.unlockedParts].sort()).toEqual([...DEFAULT_OWNED].sort());
  });
});
