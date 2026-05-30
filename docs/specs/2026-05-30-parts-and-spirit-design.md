# SpinClash — 3-Part Body + Spirit (reconciled spec)

> Restructure each beyblade into **three swappable parts + a Spirit**. Grounded in the
> real codebase; reconciled against an adversarial gap-check (10 issues, 3 blockers).

## Locked decisions
- **Part names:** **Crest** (top) / **Core** (mid) / **Tip** (bottom).
- **Spirit:** **cosmetic + themed buff** — erupts on the existing charge→E special AND grants a small per-type effect.
- **First build:** **full vertical slice** — one beyblade visibly part-driven *and* stat-driven, end to end.
- **Spirit art:** **recognizable beasts** (dragon / phoenix / tiger / turtle silhouettes), low-poly translucent.

## The three parts → our sim
- **Crest (Energy Layer):** sets `top.type` (drives `TYPE_MATRIX` triangle) + blade silhouette. Spikes=attack, blocks=defense, fins=stamina/balance.
- **Core (Forge Disc):** weight → `mass` (knockback resist) + `maxSpin` (stamina pool).
- **Tip (Driver):** movement → `speedMul` + `dashCdMul` + `ringoutRisk` (drift toward rim).

## ARCHITECTURE (blocker fixes — non-negotiable)
1. **`createTop` is UNCHANGED.** It keeps `TYPE_MODS` so bare `createTop({id,type})` yields today's exact per-type stats. → preserves `top.test.ts`, `phase2.test.ts`, the enemy, `createMatch`/`reset`/preview. (gap #1, #2)
2. **Parts apply as DELTAS over that base**, via a new pure `applyParts(top, build)` in `src/sim/parts.ts`, called in `buildFight` on the **player only**, **before** `applyLoadout`. A "stock" build = all-neutral deltas = no change (regression-safe). (gap #1, #2, #8)
3. **`passiveDecayMul` STAYS exported & used.** Do NOT delete it. Add `top.partDecayMul` (default 1); `match.ts:147` reads `passiveDecayMul(top.type) * top.partDecayMul`. → `phase2.test.ts:3,36` untouched. (gap #3)
4. **New Top fields:** `speedMul`/`dashCdMul` already exist (boon block). Add `ringoutRisk:number` (default 1) and `partDecayMul:number` (default 1), initialized in `createTop` alongside the boon block. Do **not** add `burstRes` (no consumer — deferred). (gap #5)
5. **`ringoutRisk` wiring is a real physics edit:** in `applyBowlAndRingout` (`physics.ts:74`), `pull /= top.ringoutRisk` (higher risk = weaker centering). Add a `physics.test.ts` case. (gap #5)
6. **Spirit is driven from `scene.ts` `syncTop`** (which has the Top + its type), NOT from `juice.handle` (the `special` event only carries `who`). Add `{kind:'special'; who; charge}` — capture `charge` in `triggerSpecial` BEFORE it's zeroed (`match.ts:119`). A per-top `spiritTimer` animates opacity/scale like the blur pattern (`scene.ts:393-398`). (gap #4)
7. **Themed buff lives in the sim** (`triggerSpecial`, tested): attack=+knockback impulse, defense=brief damage-reduction, stamina=heal spin, balance=small of each. New `parts.test.ts` covers it.
8. **TopRender redefine:** replace `variants:Map` + visibility-swap with one assembled `{group, blur, spirit}`; re-point the blur read; keep `meshFor` returning `tr.group` so juice squash/flash are unaffected. Rebuild only between fights. (gap #7)
9. **HUD stat readout:** add a tiny mass/speed/stamina line so build changes are observable (else Phase verification has nothing to see). (gap #6)
10. **E binding already exists** (`SPECIAL_KEYS=['KeyE']` in `core/input.ts`) — confirmed. (gap #9)

## Stat pipeline order (exact)
`createTop(base per-type)` → `applyParts(player, build)` [deltas] → `applyLoadout(player)` [boons] → enemy `maxSpin *= depth` → launch sets `spin = maxSpin * frac`. Parts and boon `maxSpinMul` compound — budget accordingly. (gap #8)

## Data model (`src/sim/parts.ts`, pure, mirrors boons.ts)
```ts
export type Slot = 'crest' | 'core' | 'tip';
export interface PartStats { type?: TopType; massMul?: number; maxSpinMul?: number;
  decayMul?: number; speedMul?: number; dashCdMul?: number; ringoutRiskMul?: number; }
export interface PartVisual { disc?; discH?; seg?; blades?; bladeKind?; bladeLen?; tip?; }
export interface Part { id; slot: Slot; name; rarity; stats: PartStats; visual: PartVisual; }
export interface Build { crest: string; core: string; tip: string; }   // spirit derives from crest type
export const PARTS: Record<string, Part>;
export function applyParts(top: Top, build: Build): void;   // multiplies deltas onto base
export const STOCK_BUILD: Build;                            // all-neutral
```

## Spirit (themed beast)
- One per type: attack=phoenix/red-gold, defense=turtle/green, stamina=serpent/cyan, balance=tiger/white.
- Low-poly translucent (`opacity~0.35, depthWrite:false`); the ONLY emissive special-case; never touched by `punchTop`.
- Rises (scale 0→~5×, opacity 0→0.4, ease-out), holds ~0.5s, recedes — driven by `spiritTimer` from the `special` event in scene.

## Launch scope (vertical slice)
4 Crests (= the 4 types) + 3 Cores + 3 Tips + 4 Spirits (type-locked). Stock build per type reproduces today's balance.

## Build order (small, each verifiable, sim stays tested)
- **A. `parts.ts` + `applyParts` + `parts.test.ts`** (pure; stock build == TYPE_MODS regression guard). +`ringoutRisk`/`partDecayMul` on Top; `physics.ts` ringoutRisk edit + test. Verify: `tsc` + tests green.
- **B. Wire into run:** `RunState.build`, `buildFight` calls `applyParts` (player), enemy stock. Themed buff in `triggerSpecial` + tests. Verify: tests green, in-browser unchanged for stock.
- **C. Visual assembly:** `makeCrest/Core/Tip` + `assembleBuild`; redefine `TopRender`; re-point blur. Verify in-browser: 3 stacked parts render for all types.
- **D. Spirit beast:** `makeSpiritMesh` per type + `spiritTimer` on `special`; add `charge` to event. Verify: press E → beast erupts.
- **E. Build screen:** extend `typeselect.ts` to 3-slot picker → emits `Build` into `createRun` (change signature + main.ts atomically). HUD stat readout. Verify: pick mixed parts → stats + visuals change.
- **F. Shop/unlocks (later):** persisted `unlockedParts`, coins, ≤6 synergies.
