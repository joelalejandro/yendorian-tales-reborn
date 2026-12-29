import type {
  OreType,
  PartyState,
  UnifiedCell,
  WorldProgressState,
} from './types';
import { computeHeroDerivedStats } from './stats-and-skills';
import { makeCellKey } from './book1-systems';

export const ORE_BASE_PRICES: Readonly<Record<OreType, number>> = Object.freeze({
  lead: 10,
  iron: 18,
  copper: 26,
  nickel: 35,
  silver: 55,
  gold: 90,
  platinum: 145,
  nuore: 70,
});

export type MiningGearId =
  | 'mining_tools'
  | 'mine_cart'
  | 'torches_5'
  | 'horse_deed'
  | 'boat_charter'
  | 'food_10';

export interface MiningStoreItem {
  readonly id: MiningGearId;
  readonly name: string;
  readonly cost: number;
  readonly description: string;
}

export const MINING_STORE_CATALOG: readonly MiningStoreItem[] = Object.freeze([
  {
    id: 'mining_tools',
    name: 'Mining Tools (Pickaxe & Wrench)',
    cost: 120,
    description: 'Allows extracting ore/Nuore veins and repairing broken minecart tracks.',
  },
  {
    id: 'mine_cart',
    name: 'Mine Cart',
    cost: 350,
    description: 'Ride mine rail tracks at 2.0x speed while waiving all ore weight.',
  },
  {
    id: 'torches_5',
    name: 'Bundle of 5 Torches',
    cost: 40,
    description: 'Essential illumination for deep underground mines and caverns.',
  },
  {
    id: 'horse_deed',
    name: 'Deed to a Horse',
    cost: 400,
    description: 'Increases overworld travel speed to 1.6x (1.75x with Magical Horse Shoe).',
  },
  {
    id: 'boat_charter',
    name: 'Ferry Boat Charter',
    cost: 250,
    description: 'Authorizes water crossings to islands and coastal dungeons.',
  },
  {
    id: 'food_10',
    name: 'Trail Rations (10)',
    cost: 30,
    description: 'Restores party stamina while resting between expeditions.',
  },
]);

export function buyMiningGear(
  party: PartyState,
  gearId: MiningGearId,
): { party: PartyState; purchased: boolean; message: string } {
  const item = MINING_STORE_CATALOG.find((g) => g.id === gearId);
  if (!item) {
    return { party, purchased: false, message: 'Unknown store item.' };
  }
  if (gearId === 'mining_tools' && party.hasMiningTools) {
    return { party, purchased: false, message: 'Party already owns Mining Tools.' };
  }
  if (gearId === 'mine_cart' && party.hasMineCart) {
    return { party, purchased: false, message: 'Party already owns a Mine Cart.' };
  }
  if (gearId === 'horse_deed' && party.hasHorse) {
    return { party, purchased: false, message: 'Party already owns a Horse.' };
  }
  if (gearId === 'boat_charter' && party.hasBoat) {
    return { party, purchased: false, message: 'Party already holds a Boat Charter.' };
  }
  if (party.gold < item.cost) {
    return {
      party,
      purchased: false,
      message: `Not enough gold for ${item.name} (need ${item.cost}g, have ${party.gold}g).`,
    };
  }

  const nextParty: PartyState = {
    ...party,
    gold: party.gold - item.cost,
    hasMiningTools: gearId === 'mining_tools' ? true : party.hasMiningTools,
    hasMineCart: gearId === 'mine_cart' ? true : party.hasMineCart,
    hasHorse: gearId === 'horse_deed' ? true : party.hasHorse,
    hasBoat: gearId === 'boat_charter' ? true : party.hasBoat,
    torches: gearId === 'torches_5' ? party.torches + 5 : party.torches,
    food: gearId === 'food_10' ? party.food + 10 : party.food,
  };
  return {
    party: nextParty,
    purchased: true,
    message: `Purchased ${item.name} for ${item.cost}g.`,
  };
}

export function mineOreVein(
  party: PartyState,
  world: WorldProgressState,
  mapId: string,
  x: number,
  y: number,
  cell: UnifiedCell,
  rng: () => number = Math.random,
): { party: PartyState; world: WorldProgressState; mined: boolean; oreType?: OreType; amount: number; message: string } {
  const isVein = cell.kind === 'ore_vein' || cell.kind === 'nuore_vein' || Boolean(cell.vein);
  if (!isVein) {
    return { party, world, mined: false, amount: 0, message: 'There is no mineable vein here.' };
  }
  if (!party.hasMiningTools) {
    return {
      party,
      world,
      mined: false,
      amount: 0,
      message: 'Mining Tools are required to extract ore from cavern walls.',
    };
  }
  const key = makeCellKey(mapId, x, y);
  if (cell.vein?.depleted || world.depletedVeinKeys.includes(key)) {
    return { party, world, mined: false, amount: 0, message: 'This vein has already been mined dry.' };
  }

  const oreType: OreType =
    cell.vein?.oreType ?? (cell.kind === 'nuore_vein' ? 'nuore' : 'iron');
  const bestBonus = party.heroes.reduce((best, h) => {
    const derived = computeHeroDerivedStats(h);
    return Math.max(best, derived.miningYieldBonus);
  }, 0);

  const amount = Math.max(1, 2 + Math.floor(rng() * 3) + bestBonus);
  const nextParty: PartyState = {
    ...party,
    ore: {
      ...party.ore,
      [oreType]: party.ore[oreType] + amount,
    },
  };
  const nextWorld: WorldProgressState = {
    ...world,
    depletedVeinKeys: [...world.depletedVeinKeys, key],
  };

  return {
    party: nextParty,
    world: nextWorld,
    mined: true,
    oreType,
    amount,
    message: `Extracted ${amount} units of ${oreType === 'nuore' ? 'raw Nuore' : `${oreType} ore`}!`,
  };
}

export function refineRawNuore(
  party: PartyState,
  rawAmount: number,
  opts?: { viaAlchemist?: boolean },
): { party: PartyState; refined: number; goldSpent: number; message: string } {
  const units = Math.min(Math.max(0, Math.floor(rawAmount)), party.ore.nuore);
  if (units <= 0) {
    return { party, refined: 0, goldSpent: 0, message: 'No raw Nuore available to refine.' };
  }

  const alchemist = party.heroes.find((h) => h.characterClass === 'alchemist' && h.hp > 0);
  const useAlchemist = Boolean(opts?.viaAlchemist && alchemist);
  const goldCost = useAlchemist ? 0 : units * 15;

  if (party.gold < goldCost) {
    return {
      party,
      refined: 0,
      goldSpent: 0,
      message: `Mining Company refining costs ${goldCost}g (have ${party.gold}g).`,
    };
  }

  const yieldPerUnit = useAlchemist && alchemist && alchemist.skills.miningAppraisal >= 25 ? 3 : 2;
  const processedGained = units * yieldPerUnit;

  return {
    party: {
      ...party,
      gold: party.gold - goldCost,
      ore: {
        ...party.ore,
        nuore: party.ore.nuore - units,
      },
      processedNuore: party.processedNuore + processedGained,
    },
    refined: processedGained,
    goldSpent: goldCost,
    message: useAlchemist
      ? `${alchemist!.name} refined ${units} raw Nuore into ${processedGained} Processed Nuore!`
      : `Mining Company refined ${units} raw Nuore into ${processedGained} Processed Nuore for ${goldCost}g.`,
  };
}

export function sellOre(
  party: PartyState,
  oreType: OreType,
  quantity: number,
): { party: PartyState; sold: number; goldEarned: number; message: string } {
  const available = party.ore[oreType];
  const units = Math.min(Math.max(0, Math.floor(quantity)), available);
  if (units <= 0) {
    return { party, sold: 0, goldEarned: 0, message: `No ${oreType} ore to sell.` };
  }
  const bestMerchant = party.heroes.reduce((best, h) => {
    const derived = computeHeroDerivedStats(h);
    return Math.max(best, derived.merchantModifier);
  }, 1.0);
  const unitPrice = Math.max(1, Math.round(ORE_BASE_PRICES[oreType] * bestMerchant));
  const goldEarned = unitPrice * units;

  return {
    party: {
      ...party,
      gold: party.gold + goldEarned,
      ore: {
        ...party.ore,
        [oreType]: available - units,
      },
    },
    sold: units,
    goldEarned,
    message: `Sold ${units} ${oreType} ore for ${goldEarned}g (${unitPrice}g/unit).`,
  };
}
