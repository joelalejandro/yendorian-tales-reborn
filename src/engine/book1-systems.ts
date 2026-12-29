import type {
  LightingProfile,
  PartyState,
  UnifiedCell,
  WorldProgressState,
} from './types';
import { computeHeroDerivedStats } from './stats-and-skills';

export function makeCellKey(mapId: string, x: number, y: number): string {
  return `${mapId}:${x},${y}`;
}

export function isRailRepaired(
  world: WorldProgressState,
  mapId: string,
  x: number,
  y: number,
): boolean {
  return world.repairedRailKeys.includes(makeCellKey(mapId, x, y));
}

export function canTraverseRailCell(
  cell: UnifiedCell,
  world: WorldProgressState,
  mapId: string,
  x: number,
  y: number,
): { allowed: boolean; broken: boolean; reason?: string } {
  const isBroken = cell.kind === 'rail_broken' || Boolean(cell.rail?.broken);
  if (!isBroken) {
    return { allowed: true, broken: false };
  }
  if (isRailRepaired(world, mapId, x, y)) {
    return { allowed: true, broken: false };
  }
  return {
    allowed: false,
    broken: true,
    reason: 'Broken minecart track blocks passage. Use Mining Tools to repair it.',
  };
}

export function repairBrokenRail(
  party: PartyState,
  world: WorldProgressState,
  mapId: string,
  x: number,
  y: number,
  cell: UnifiedCell,
): { world: WorldProgressState; repaired: boolean; message: string } {
  const isBroken = cell.kind === 'rail_broken' || Boolean(cell.rail?.broken);
  if (!isBroken) {
    return { world, repaired: false, message: 'This rail track does not need repair.' };
  }
  const key = makeCellKey(mapId, x, y);
  if (world.repairedRailKeys.includes(key)) {
    return { world, repaired: false, message: 'This rail section is already repaired.' };
  }
  if (!party.hasMiningTools) {
    return {
      world,
      repaired: false,
      message: 'You need Mining Tools from the Mining Company to repair broken rails.',
    };
  }
  return {
    world: {
      ...world,
      repairedRailKeys: [...world.repairedRailKeys, key],
    },
    repaired: true,
    message: 'Repaired the broken minecart track! Rails are now passable.',
  };
}

export function boardMineCart(
  party: PartyState,
  cell: UnifiedCell,
  world: WorldProgressState,
  mapId: string,
  x: number,
  y: number,
): { party: PartyState; boarded: boolean; message: string } {
  if (!party.hasMineCart) {
    return {
      party,
      boarded: false,
      message: 'You do not own a Mine Cart yet. Purchase one at the Mining Company.',
    };
  }
  const onRail = cell.kind === 'rail_track' || cell.kind === 'rail_broken' || Boolean(cell.rail);
  if (!onRail) {
    return { party, boarded: false, message: 'Move onto a mine rail track to board the Mine Cart.' };
  }
  const railCheck = canTraverseRailCell(cell, world, mapId, x, y);
  if (!railCheck.allowed) {
    return { party, boarded: false, message: railCheck.reason ?? 'Track is broken.' };
  }
  return {
    party: { ...party, ridingMineCart: true },
    boarded: true,
    message: 'Boarded the Mine Cart! Speed boosted to 2.0x and ore encumbrance waived.',
  };
}

export function dismountMineCart(party: PartyState): PartyState {
  if (!party.ridingMineCart) return party;
  return { ...party, ridingMineCart: false };
}

export function hasMagicalHorseShoe(party: PartyState): boolean {
  if (party.sharedBackpack.some((it) => it.itemId === 63)) return true;
  return party.heroes.some((h) => h.backpack.some((it) => it.itemId === 63));
}

export function computeTravelSpeedMultiplier(
  party: PartyState,
  lighting: LightingProfile,
  onRail: boolean,
): number {
  if (party.ridingMineCart && onRail) {
    return 2.0;
  }
  if (lighting === 'outdoor' && party.hasHorse) {
    return hasMagicalHorseShoe(party) ? 1.75 : 1.6;
  }
  return 1.0;
}

export function canCrossWater(party: PartyState): boolean {
  return party.hasBoat;
}

export type TavernGameKind = 'high_low' | 'dice';

export interface TavernWagerOptions {
  readonly game: TavernGameKind;
  readonly wager: number;
  readonly guess?: 'high' | 'low';
}

export interface TavernWagerResult {
  readonly party: PartyState;
  readonly played: boolean;
  readonly won: boolean;
  readonly payout: number;
  readonly roll: number;
  readonly message: string;
}

export function playTavernWager(
  party: PartyState,
  opts: TavernWagerOptions,
  rng: () => number = Math.random,
): TavernWagerResult {
  if (!Number.isInteger(opts.wager) || opts.wager < 1) {
    return {
      party,
      played: false,
      won: false,
      payout: 0,
      roll: 0,
      message: 'Wager must be a positive whole number of gold pieces.',
    };
  }
  if (opts.wager > party.gold) {
    return {
      party,
      played: false,
      won: false,
      payout: 0,
      roll: 0,
      message: `Insufficient gold (have ${party.gold}g, wagered ${opts.wager}g).`,
    };
  }

  // Best Merchantry + Rogue luck slightly improves tavern odds
  const bestMerchantry = party.heroes.reduce((best, h) => {
    const derived = computeHeroDerivedStats(h);
    return Math.max(best, derived.merchantModifier);
  }, 1.0);
  const hasRogue = party.heroes.some((h) => h.characterClass === 'rogue' && h.hp > 0);
  const luckBonus = (hasRogue ? 0.04 : 0) + Math.min(0.05, Math.max(0, bestMerchantry - 1) * 0.2);

  if (opts.game === 'high_low') {
    const guess = opts.guess ?? 'high';
    const rawRoll = Math.floor(rng() * 12) + 1; // 1..12
    const roll = rawRoll;
    const isHigh = roll >= 7;
    const naturalWin = (guess === 'high' && isHigh) || (guess === 'low' && !isHigh);
    const won = naturalWin || (roll === 6 && guess === 'high' && rng() < luckBonus);
    const delta = won ? opts.wager : -opts.wager;
    return {
      party: { ...party, gold: Math.max(0, party.gold + delta) },
      played: true,
      won,
      payout: delta,
      roll,
      message: won
        ? `High-Low rolled ${roll} (${isHigh ? 'High' : 'Low'}) — You win +${opts.wager}g!`
        : `High-Low rolled ${roll} (${isHigh ? 'High' : 'Low'}) — You lose ${opts.wager}g.`,
    };
  }

  // Dice roll: 2d6, win on 7+ (or 6 with luck edge)
  const d1 = Math.floor(rng() * 6) + 1;
  const d2 = Math.floor(rng() * 6) + 1;
  const total = d1 + d2;
  const won = total >= 7 || (total === 6 && rng() < luckBonus);
  const multiplier = total === 12 ? 2 : 1;
  const delta = won ? opts.wager * multiplier : -opts.wager;
  return {
    party: { ...party, gold: Math.max(0, party.gold + delta) },
    played: true,
    won,
    payout: delta,
    roll: total,
    message: won
      ? `Rolled ${d1} + ${d2} = ${total}${total === 12 ? ' (DOUBLE SIXES!)' : ''} — You win +${delta}g!`
      : `Rolled ${d1} + ${d2} = ${total} — House takes ${opts.wager}g.`,
  };
}
