import type { PartyState, WorldProgressState } from './types';

export type StrongholdTraderId = 'smith' | 'alchemist' | 'healer';

export interface StrongholdTraderDef {
  readonly id: StrongholdTraderId;
  readonly name: string;
  readonly requiredTier: number;
  readonly recruitCost: number;
  readonly benefit: string;
}

export const STRONGHOLD_TRADERS: readonly StrongholdTraderDef[] = Object.freeze([
  {
    id: 'smith',
    name: 'Master Dwarven Blacksmith',
    requiredTier: 1,
    recruitCost: 350,
    benefit: 'Grants 20% discount on all stronghold repairs and +1..+5 enhancements.',
  },
  {
    id: 'alchemist',
    name: 'Resident Nuore Alchemist',
    requiredTier: 2,
    recruitCost: 450,
    benefit: 'Refines raw Nuore for free and yields +3 Processed Nuore per collection.',
  },
  {
    id: 'healer',
    name: 'Abbey High Healer',
    requiredTier: 2,
    recruitCost: 400,
    benefit: 'Restores full party HP/MP and cures all statuses at zero cost.',
  },
]);

export const STRONGHOLD_TIER_NAMES = Object.freeze([
  'Undeveloped Plot',
  'Frontier Outpost',
  'Fortified Keep',
  'Grand Citadel of Thaine',
] as const);

export const MAX_STRONGHOLD_PARCELS = 5 as const;
export const MAX_STRONGHOLD_TIER = 3 as const;

export interface StrongholdState {
  readonly parcels: number;
  readonly tier: number;
  readonly tierName: string;
  readonly traders: readonly StrongholdTraderId[];
  readonly discountPct: number;
  readonly recurringGoldIncome: number;
  readonly recurringNuoreIncome: number;
}

export function getStrongholdState(world: WorldProgressState): StrongholdState {
  const parcels = Math.max(
    0,
    Math.min(MAX_STRONGHOLD_PARCELS, Number(world.questFlags['stronghold_parcels'] ?? 0) || 0),
  );
  const tier = Math.max(
    0,
    Math.min(MAX_STRONGHOLD_TIER, Number(world.questFlags['stronghold_tier'] ?? 0) || 0),
  );
  const traders: StrongholdTraderId[] = [];
  if (world.questFlags['stronghold_trader_smith']) traders.push('smith');
  if (world.questFlags['stronghold_trader_alchemist']) traders.push('alchemist');
  if (world.questFlags['stronghold_trader_healer']) traders.push('healer');

  const discountPct = (traders.includes('smith') ? 20 : 0) + tier * 5;
  const recurringGoldIncome = parcels * 45 + tier * 80;
  const recurringNuoreIncome = (traders.includes('alchemist') ? 3 : 0) + (tier >= 3 ? 2 : 0);

  return {
    parcels,
    tier,
    tierName: STRONGHOLD_TIER_NAMES[tier] ?? 'Frontier Outpost',
    traders,
    discountPct,
    recurringGoldIncome,
    recurringNuoreIncome,
  };
}

export function getNextParcelCost(currentParcels: number): number {
  return 300 + currentParcels * 150;
}

export function getNextTierCost(currentTier: number): number {
  const table = [500, 1000, 1800] as const;
  return table[currentTier] ?? 0;
}

export function purchaseStrongholdParcel(
  party: PartyState,
  world: WorldProgressState,
): { party: PartyState; world: WorldProgressState; purchased: boolean; message: string } {
  const state = getStrongholdState(world);
  if (state.parcels >= MAX_STRONGHOLD_PARCELS) {
    return { party, world, purchased: false, message: 'All 5 Stronghold land parcels are already owned.' };
  }
  const cost = getNextParcelCost(state.parcels);
  if (party.gold < cost) {
    return {
      party,
      world,
      purchased: false,
      message: `Need ${cost}g to purchase land parcel #${state.parcels + 1} (have ${party.gold}g).`,
    };
  }

  const nextParcels = state.parcels + 1;
  const nextWorld: WorldProgressState = {
    ...world,
    questFlags: {
      ...world.questFlags,
      stronghold_parcels: nextParcels,
      book3_stronghold_rally: true,
    },
  };
  return {
    party: { ...party, gold: party.gold - cost },
    world: nextWorld,
    purchased: true,
    message: `Purchased Stronghold land parcel #${nextParcels} for ${cost}g!`,
  };
}

export function upgradeStrongholdTier(
  party: PartyState,
  world: WorldProgressState,
): { party: PartyState; world: WorldProgressState; upgraded: boolean; message: string } {
  const state = getStrongholdState(world);
  if (state.parcels <= 0) {
    return {
      party,
      world,
      upgraded: false,
      message: 'Purchase at least 1 land parcel before constructing Stronghold upgrades.',
    };
  }
  if (state.tier >= MAX_STRONGHOLD_TIER) {
    return { party, world, upgraded: false, message: 'Stronghold is already at Grand Citadel tier!' };
  }
  const cost = getNextTierCost(state.tier);
  if (party.gold < cost) {
    return {
      party,
      world,
      upgraded: false,
      message: `Need ${cost}g to upgrade Stronghold to Tier ${state.tier + 1} (have ${party.gold}g).`,
    };
  }

  const nextTier = state.tier + 1;
  return {
    party: { ...party, gold: party.gold - cost },
    world: {
      ...world,
      questFlags: {
        ...world.questFlags,
        stronghold_tier: nextTier,
      },
    },
    upgraded: true,
    message: `Upgraded Stronghold to ${STRONGHOLD_TIER_NAMES[nextTier]} for ${cost}g!`,
  };
}

export function recruitStrongholdTrader(
  party: PartyState,
  world: WorldProgressState,
  traderId: StrongholdTraderId,
): { party: PartyState; world: WorldProgressState; recruited: boolean; message: string } {
  const state = getStrongholdState(world);
  const def = STRONGHOLD_TRADERS.find((t) => t.id === traderId);
  if (!def) {
    return { party, world, recruited: false, message: 'Unknown trader.' };
  }
  if (state.traders.includes(traderId)) {
    return { party, world, recruited: false, message: `${def.name} is already resident at your Stronghold.` };
  }
  if (state.tier < def.requiredTier) {
    return {
      party,
      world,
      recruited: false,
      message: `${def.name} requires Stronghold Tier ${def.requiredTier} (${STRONGHOLD_TIER_NAMES[def.requiredTier]}).`,
    };
  }
  if (party.gold < def.recruitCost) {
    return {
      party,
      world,
      recruited: false,
      message: `Need ${def.recruitCost}g to attract ${def.name} (have ${party.gold}g).`,
    };
  }

  return {
    party: { ...party, gold: party.gold - def.recruitCost },
    world: {
      ...world,
      questFlags: {
        ...world.questFlags,
        [`stronghold_trader_${traderId}`]: true,
      },
    },
    recruited: true,
    message: `${def.name} has moved into your Stronghold!`,
  };
}

export function collectStrongholdBenefits(
  party: PartyState,
  world: WorldProgressState,
): { party: PartyState; collectedGold: number; collectedNuore: number; healed: boolean; message: string } {
  const state = getStrongholdState(world);
  if (state.parcels <= 0) {
    return {
      party,
      collectedGold: 0,
      collectedNuore: 0,
      healed: false,
      message: 'Purchase Stronghold land first to receive resident tribute and benefits.',
    };
  }

  const healed = state.traders.includes('healer');
  const nextParty: PartyState = {
    ...party,
    gold: party.gold + state.recurringGoldIncome,
    processedNuore: party.processedNuore + state.recurringNuoreIncome,
    heroes: healed
      ? party.heroes.map((h) => ({ ...h, hp: h.maxHp, mp: h.maxMp, statuses: [] }))
      : party.heroes,
  };

  return {
    party: nextParty,
    collectedGold: state.recurringGoldIncome,
    collectedNuore: state.recurringNuoreIncome,
    healed,
    message: `Collected ${state.recurringGoldIncome}g tribute${
      state.recurringNuoreIncome > 0 ? `, +${state.recurringNuoreIncome} Processed Nuore` : ''
    }${healed ? ', and free Abbey healing' : ''}!`,
  };
}
