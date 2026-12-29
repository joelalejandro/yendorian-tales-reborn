import { describe, expect, it } from 'vitest';
import { createDefaultWorldProgress, SaveManager } from '../src/engine/save-manager';
import { createPrebuiltParty } from '../src/engine/stats-and-skills';
import { DEFAULT_SETTINGS, SAVE_SCHEMA_VERSION } from '../src/engine/types';
import {
  collectStrongholdBenefits,
  getStrongholdState,
  purchaseStrongholdParcel,
  recruitStrongholdTrader,
  upgradeStrongholdTier,
} from '../src/engine/stronghold';

describe('Task 4.2 — Tyrants Stronghold Real-Estate Builder & Persistence', () => {
  it('validates land purchase, upgrade tiers, resident trader unlocks, recurring benefits, and JSON save round-trip', () => {
    let party = createPrebuiltParty();
    party.gold = 6000;
    let world = createDefaultWorldProgress();

    // Cannot upgrade before buying land
    expect(upgradeStrongholdTier(party, world).upgraded).toBe(false);

    // Purchase 2 land parcels
    let res = purchaseStrongholdParcel(party, world);
    expect(res.purchased).toBe(true);
    party = res.party;
    world = res.world;

    res = purchaseStrongholdParcel(party, world);
    expect(res.purchased).toBe(true);
    party = res.party;
    world = res.world;

    expect(getStrongholdState(world).parcels).toBe(2);

    // Upgrade to Tier 1 (Frontier Outpost) and recruit Blacksmith
    let up = upgradeStrongholdTier(party, world);
    expect(up.upgraded).toBe(true);
    party = up.party;
    world = up.world;

    // Alchemist requires Tier 2 -> rejected at Tier 1
    expect(recruitStrongholdTrader(party, world, 'alchemist').recruited).toBe(false);

    let rec = recruitStrongholdTrader(party, world, 'smith');
    expect(rec.recruited).toBe(true);
    party = rec.party;
    world = rec.world;

    // Upgrade to Tier 2 (Fortified Keep) and recruit Alchemist & Healer
    up = upgradeStrongholdTier(party, world);
    expect(up.upgraded).toBe(true);
    party = up.party;
    world = up.world;

    rec = recruitStrongholdTrader(party, world, 'alchemist');
    expect(rec.recruited).toBe(true);
    party = rec.party;
    world = rec.world;

    rec = recruitStrongholdTrader(party, world, 'healer');
    expect(rec.recruited).toBe(true);
    party = rec.party;
    world = rec.world;

    // Collect tribute, Processed Nuore, and free healing
    party.heroes[0]!.hp = 5;
    const goldBefore = party.gold;
    const nuoreBefore = party.processedNuore;
    const col = collectStrongholdBenefits(party, world);
    expect(col.collectedGold).toBeGreaterThan(0);
    expect(col.collectedNuore).toBe(3);
    expect(col.healed).toBe(true);
    expect(col.party.gold).toBe(goldBefore + col.collectedGold);
    expect(col.party.processedNuore).toBe(nuoreBefore + 3);
    expect(col.party.heroes[0]!.hp).toBe(col.party.heroes[0]!.maxHp);

    // Verify Stronghold state persists cleanly through SaveManager JSON export/import
    const sm = new SaveManager();
    const rawJson = sm.exportJson({
      schemaVersion: SAVE_SCHEMA_VERSION,
      book: 'book3',
      mapId: 'book3:world',
      areaName: 'THAINE',
      pose: { x: 40, y: 20, facing: 0 },
      torchLit: false,
      torchFuel: 100,
      playTimeSeconds: 900,
      savedAt: new Date().toISOString(),
      party: col.party,
      world,
      settings: { ...DEFAULT_SETTINGS },
    });
    const restored = sm.importJson(rawJson);
    const restoredSh = getStrongholdState(restored.world);
    expect(restoredSh.parcels).toBe(2);
    expect(restoredSh.tier).toBe(2);
    expect(restoredSh.traders).toEqual(['smith', 'alchemist', 'healer']);
  });
});
