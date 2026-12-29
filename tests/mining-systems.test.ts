import { describe, expect, it } from 'vitest';
import type { UnifiedCell } from '../src/engine/types';
import { createDefaultWorldProgress } from '../src/engine/save-manager';
import { createPrebuiltParty, createCustomHero } from '../src/engine/stats-and-skills';
import { computeHeroEncumbrance, createItemInstance } from '../src/engine/inventory-smithing';
import {
  boardMineCart,
  canCrossWater,
  canTraverseRailCell,
  computeTravelSpeedMultiplier,
  playTavernWager,
  repairBrokenRail,
} from '../src/engine/book1-systems';
import { buyMiningGear, mineOreVein, refineRawNuore, sellOre } from '../src/engine/mining-economy';

function makeCell(overrides: Partial<UnifiedCell>): UnifiedCell {
  return {
    kind: 'mine_floor',
    passable: true,
    water: false,
    ceiling: true,
    wallTexId: 1,
    floorTexId: 1,
    ceilingTexId: 1,
    rawFlags: 0,
    ...overrides,
  };
}

describe('Task 2.4 — Minecarts, Mining Economy, Travel & Gambling', () => {
  it('completes the full Book I mining loop: buy tools/cart -> board rails -> repair broken rail -> mine -> refine -> sell', () => {
    let party = createPrebuiltParty();
    party.gold = 1000;
    party.hasMiningTools = false;
    party.hasMineCart = false;
    let world = createDefaultWorldProgress();

    // 1. Buy Mining Tools and Mine Cart at Mining Company Store
    const toolsRes = buyMiningGear(party, 'mining_tools');
    expect(toolsRes.purchased).toBe(true);
    party = toolsRes.party;
    expect(party.hasMiningTools).toBe(true);

    const cartRes = buyMiningGear(party, 'mine_cart');
    expect(cartRes.purchased).toBe(true);
    party = cartRes.party;
    expect(party.hasMineCart).toBe(true);

    // 2. Board rails -> 2.0x speed and zero ore encumbrance
    const railCell = makeCell({
      kind: 'rail_track',
      rail: { shape: 'straight_ns', broken: false },
    });
    const boardRes = boardMineCart(party, railCell, world, 'book1:mine', 10, 10);
    expect(boardRes.boarded).toBe(true);
    party = boardRes.party;
    expect(computeTravelSpeedMultiplier(party, 'mine', true)).toBe(2.0);

    // 3. Broken rail blocks passage until repaired with Mining Tools
    const brokenRail = makeCell({
      kind: 'rail_broken',
      rail: { shape: 'straight_ns', broken: true },
    });
    expect(canTraverseRailCell(brokenRail, world, 'book1:mine', 10, 11).allowed).toBe(false);
    const repairRes = repairBrokenRail(party, world, 'book1:mine', 10, 11, brokenRail);
    expect(repairRes.repaired).toBe(true);
    world = repairRes.world;
    expect(canTraverseRailCell(brokenRail, world, 'book1:mine', 10, 11).allowed).toBe(true);

    // 4. Mine silver ore vein and raw Nuore vein
    const silverVein = makeCell({
      kind: 'ore_vein',
      passable: false,
      vein: { oreType: 'silver', depleted: false },
    });
    const mineSilver = mineOreVein(party, world, 'book1:mine', 11, 11, silverVein, () => 0.5);
    expect(mineSilver.mined).toBe(true);
    expect(mineSilver.amount).toBeGreaterThanOrEqual(3);
    party = mineSilver.party;
    world = mineSilver.world;

    // Re-mining same depleted vein fails
    const secondTry = mineOreVein(party, world, 'book1:mine', 11, 11, silverVein, () => 0.5);
    expect(secondTry.mined).toBe(false);

    const nuoreVein = makeCell({
      kind: 'nuore_vein',
      passable: false,
      vein: { oreType: 'nuore', depleted: false },
    });
    const mineNuore = mineOreVein(party, world, 'book1:mine', 12, 11, nuoreVein, () => 0.5);
    expect(mineNuore.mined).toBe(true);
    party = mineNuore.party;
    world = mineNuore.world;

    // Riding minecart waives ore weight
    expect(computeHeroEncumbrance(party.heroes[0]!, party).oreWeight).toBe(0);

    // 5. Refine raw Nuore (Mining Company & Alchemist)
    const processedBefore = party.processedNuore;
    const refineRes = refineRawNuore(party, 2, { viaAlchemist: false });
    expect(refineRes.refined).toBe(4);
    expect(refineRes.goldSpent).toBe(30);
    party = refineRes.party;
    expect(party.processedNuore).toBe(processedBefore + 4);

    // Alchemist refines for free with bonus yield
    const alchemistParty = {
      ...party,
      heroes: [
        createCustomHero({
          id: 'alch',
          name: 'Zara',
          gender: 'female',
          characterClass: 'alchemist',
          portraitId: 'portrait-alch',
        }),
        ...party.heroes.slice(1),
      ],
    };
    const alchRefine = refineRawNuore(alchemistParty, 1, { viaAlchemist: true });
    expect(alchRefine.goldSpent).toBe(0);
    expect(alchRefine.refined).toBe(3);

    // 6. Sell silver ore for gold
    const goldBeforeSell = party.gold;
    const sellRes = sellOre(party, 'silver', party.ore.silver);
    expect(sellRes.goldEarned).toBeGreaterThan(0);
    expect(sellRes.party.gold).toBe(goldBeforeSell + sellRes.goldEarned);
    expect(sellRes.party.ore.silver).toBe(0);
  });

  it('handles Horse speed, Magical Horse Shoe, Boat water crossing, and Tavern wagering validation', () => {
    let party = createPrebuiltParty();
    party.gold = 900;

    expect(canCrossWater(party)).toBe(false);
    expect(computeTravelSpeedMultiplier(party, 'outdoor', false)).toBe(1.0);

    party = buyMiningGear(party, 'horse_deed').party;
    expect(computeTravelSpeedMultiplier(party, 'outdoor', false)).toBe(1.6);

    party.sharedBackpack.push(createItemInstance(63)); // Magical Horse Shoe
    expect(computeTravelSpeedMultiplier(party, 'outdoor', false)).toBe(1.75);

    party = buyMiningGear(party, 'boat_charter').party;
    expect(canCrossWater(party)).toBe(true);

    // Gambling validation: reject wager exceeding gold or non-positive
    const invalidHigh = playTavernWager(party, { game: 'high_low', wager: 9999, guess: 'high' });
    expect(invalidHigh.played).toBe(false);

    const invalidZero = playTavernWager(party, { game: 'dice', wager: 0 });
    expect(invalidZero.played).toBe(false);

    // Winning High-Low roll (rng = 0.8 -> roll 10 -> High)
    const goldBefore = party.gold;
    const winRes = playTavernWager(party, { game: 'high_low', wager: 50, guess: 'high' }, () => 0.8);
    expect(winRes.played).toBe(true);
    expect(winRes.won).toBe(true);
    expect(winRes.party.gold).toBe(goldBefore + 50);

    // Losing Dice roll (rng = 0.1 -> 1+1 = 2)
    const loseRes = playTavernWager(winRes.party, { game: 'dice', wager: 30 }, () => 0.1);
    expect(loseRes.played).toBe(true);
    expect(loseRes.won).toBe(false);
    expect(loseRes.party.gold).toBe(winRes.party.gold - 30);
  });
});
