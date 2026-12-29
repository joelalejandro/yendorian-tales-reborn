import type { DifficultyMode, PartyState, WorldProgressState } from './types';

export type EnvironmentHazardKind = 'none' | 'blizzard' | 'volcanic';

export interface HazardTickResult {
  readonly hazard: EnvironmentHazardKind;
  readonly party: PartyState;
  readonly damaged: boolean;
  readonly mitigated: boolean;
  readonly damagePerHero: number;
  readonly hudBadge: string;
  readonly message: string;
}

export function resolveHazardForArea(areaName: string): EnvironmentHazardKind {
  const upper = areaName.toUpperCase();
  if (
    upper.includes('SNOW') ||
    upper.includes('BLIZZARD') ||
    upper.includes('FROST') ||
    upper.includes('ICE') ||
    upper.includes('GLACIER') ||
    upper.includes('DWARVEN HOMELAND')
  ) {
    return 'blizzard';
  }
  if (
    upper.includes('VOLCANO') ||
    upper.includes('LAVA') ||
    upper.includes('MAGMA') ||
    upper.includes('INFERNO') ||
    upper.includes('OBVERSIA')
  ) {
    return 'volcanic';
  }
  return 'none';
}

export function isHazardMitigated(
  party: PartyState,
  world: WorldProgressState,
  hazard: EnvironmentHazardKind,
): boolean {
  if (hazard === 'none') return true;
  if (hazard === 'blizzard') {
    if (world.questFlags['ward_cold']) return true;
    // Ranger Cloak (itemId 27) or Ring of Protection (itemId 30) mitigates cold exposure
    return party.heroes.some(
      (h) => h.equipment.cloak?.itemId === 27 || h.equipment.ring?.itemId === 30,
    );
  }
  if (world.questFlags['ward_heat']) return true;
  // Amulet of Anatolay (itemId 31) or Ring of Protection (itemId 30) mitigates volcanic heat
  return party.heroes.some(
    (h) => h.equipment.amulet?.itemId === 31 || h.equipment.ring?.itemId === 30,
  );
}

export function applyEnvironmentalHazardTick(
  party: PartyState,
  world: WorldProgressState,
  hazard: EnvironmentHazardKind,
  difficulty: DifficultyMode = 'modern',
): HazardTickResult {
  if (hazard === 'none') {
    return {
      hazard,
      party,
      damaged: false,
      mitigated: true,
      damagePerHero: 0,
      hudBadge: '',
      message: '',
    };
  }

  const mitigated = isHazardMitigated(party, world, hazard);
  if (mitigated) {
    return {
      hazard,
      party,
      damaged: false,
      mitigated: true,
      damagePerHero: 0,
      hudBadge: hazard === 'blizzard' ? 'SNOW (WARDED)' : 'HEAT (WARDED)',
      message:
        hazard === 'blizzard'
          ? 'Your cold wards shield the party from the freezing blizzard.'
          : 'Your heat wards protect the party from the volcanic scorch.',
    };
  }

  const dmg = difficulty === 'classic' ? 8 : 4;
  const nextParty: PartyState = {
    ...party,
    heroes: party.heroes.map((h) =>
      h.hp > 0 ? { ...h, hp: Math.max(1, h.hp - dmg) } : h,
    ),
  };
  return {
    hazard,
    party: nextParty,
    damaged: true,
    mitigated: false,
    damagePerHero: dmg,
    hudBadge: hazard === 'blizzard' ? 'FREEZING BLIZZARD' : 'VOLCANIC HEAT',
    message:
      hazard === 'blizzard'
        ? `Freezing blizzard bites the party (-${dmg} HP each). Equip a Cloak/Ring or cast Cold Ward!`
        : `Scorching volcanic heat sears the party (-${dmg} HP each). Equip an Amulet/Ring or cast Heat Ward!`,
  };
}

/**
 * Tyrants dungeon weight/mathematics scale puzzle:
 * Checks whether the sum of placed counterweight values matches the required vault target.
 */
export function evaluateWeightMathPuzzle(
  placedWeights: readonly number[],
  targetWeight: number,
  tolerance = 0,
): { solved: boolean; currentSum: number; delta: number; message: string } {
  const currentSum = placedWeights.reduce((acc, w) => acc + (Number.isFinite(w) ? w : 0), 0);
  const delta = currentSum - targetWeight;
  const solved = Math.abs(delta) <= tolerance;
  return {
    solved,
    currentSum,
    delta,
    message: solved
      ? `Counterweights balanced at ${currentSum} stones! The stone vault door grinds open.`
      : delta < 0
        ? `Scale is too light by ${Math.abs(delta)} stones (${currentSum}/${targetWeight}).`
        : `Scale is too heavy by ${delta} stones (${currentSum}/${targetWeight}).`,
  };
}

/**
 * Tyrants dungeon memory sequence puzzle:
 * Validates whether the player's rune input matches the illuminated sequence.
 */
export function evaluateMemorySequencePuzzle(
  expectedSequence: readonly string[],
  attemptSequence: readonly string[],
): { solved: boolean; matchedPrefix: number; message: string } {
  let matchedPrefix = 0;
  for (let i = 0; i < Math.min(expectedSequence.length, attemptSequence.length); i += 1) {
    if (expectedSequence[i]!.toUpperCase() === attemptSequence[i]!.toUpperCase()) {
      matchedPrefix += 1;
    } else {
      return {
        solved: false,
        matchedPrefix,
        message: `Rune #${i + 1} fizzled! Sequence reset after ${matchedPrefix} correct runes.`,
      };
    }
  }
  const solved =
    attemptSequence.length === expectedSequence.length &&
    matchedPrefix === expectedSequence.length;
  return {
    solved,
    matchedPrefix,
    message: solved
      ? 'All memory runes harmonized! The ancient barrier dissolves.'
      : `${matchedPrefix}/${expectedSequence.length} runes matched so far...`,
  };
}
