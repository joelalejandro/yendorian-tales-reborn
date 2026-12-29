import {
  ATTRIBUTE_KEYS,
  CHARACTER_CLASSES,
  CLASS_ARCHETYPES,
  SKILL_KEYS,
  type AttributeKey,
  type CharacterClass,
  type ClassArchetype,
  type DifficultyMode,
  type HeroAttributes,
  type HeroGender,
  type HeroSkills,
  type HeroState,
  type PartyState,
  type SkillKey,
} from './types';
import { createDefaultOreInventory, createEmptyEquipment } from './save-manager';

export interface ClassDefinition {
  readonly id: CharacterClass;
  readonly label: string;
  readonly archetype: ClassArchetype;
  readonly description: string;
  readonly baseHp: number;
  readonly hpPerLevel: number;
  readonly baseMp: number;
  readonly mpPerLevel: number;
  readonly baseAttributes: Readonly<HeroAttributes>;
  readonly startingSkills: Readonly<Partial<HeroSkills>>;
  readonly startingSpells: readonly number[];
  readonly allowedArmorWeight: 'light' | 'medium' | 'heavy';
  readonly canUseShield: boolean;
}

export const CLASS_DEFINITIONS: Readonly<Record<CharacterClass, ClassDefinition>> = Object.freeze({
  fighter: {
    id: 'fighter',
    label: 'Fighter',
    archetype: 'martial',
    description: 'Frontline heavy-armor warrior with highest HP growth and melee mastery.',
    baseHp: 38,
    hpPerLevel: 10,
    baseMp: 0,
    mpPerLevel: 0,
    baseAttributes: { str: 16, int: 10, wis: 10, dex: 13, con: 15, cha: 11 },
    startingSkills: { slashing: 25, bashing: 18, shieldParry: 22, dodging: 12 },
    startingSpells: [],
    allowedArmorWeight: 'heavy',
    canUseShield: true,
  },
  ranger: {
    id: 'ranger',
    label: 'Ranger',
    archetype: 'martial',
    description: 'Archery and wilderness scout with Mapping and outdoor speed edge.',
    baseHp: 32,
    hpPerLevel: 8,
    baseMp: 8,
    mpPerLevel: 2,
    baseAttributes: { str: 14, int: 11, wis: 13, dex: 16, con: 13, cha: 11 },
    startingSkills: { archery: 26, slashing: 18, mapping: 22, dodging: 18 },
    startingSpells: [1],
    allowedArmorWeight: 'medium',
    canUseShield: true,
  },
  rogue: {
    id: 'rogue',
    label: 'Rogue',
    archetype: 'martial',
    description: 'Lockpicking, trap disarming, critical strikes, and tavern luck specialist.',
    baseHp: 28,
    hpPerLevel: 7,
    baseMp: 4,
    mpPerLevel: 1,
    baseAttributes: { str: 12, int: 13, wis: 10, dex: 17, con: 12, cha: 14 },
    startingSkills: { piercing: 24, lockpickingTraps: 28, dodging: 24, merchantry: 20 },
    startingSpells: [],
    allowedArmorWeight: 'light',
    canUseShield: false,
  },
  paladin: {
    id: 'paladin',
    label: 'Paladin',
    archetype: 'clerical',
    description: 'Holy heavy-armor knight combining steel with healing and undead banishing.',
    baseHp: 34,
    hpPerLevel: 9,
    baseMp: 16,
    mpPerLevel: 4,
    baseAttributes: { str: 15, int: 10, wis: 15, dex: 11, con: 14, cha: 15 },
    startingSkills: { slashing: 20, shieldParry: 20, divineLore: 18, bashing: 16 },
    startingSpells: [1, 2],
    allowedArmorWeight: 'heavy',
    canUseShield: true,
  },
  cleric: {
    id: 'cleric',
    label: 'Cleric',
    archetype: 'clerical',
    description: 'Full divine spellbook: Healing, Cure Poison, Bless, Safe Chest Open.',
    baseHp: 28,
    hpPerLevel: 7,
    baseMp: 26,
    mpPerLevel: 7,
    baseAttributes: { str: 12, int: 12, wis: 17, dex: 11, con: 13, cha: 14 },
    startingSkills: { bashing: 18, divineLore: 28, shieldParry: 14, linguistics: 14 },
    startingSpells: [1, 2, 3, 4],
    allowedArmorWeight: 'medium',
    canUseShield: true,
  },
  druid: {
    id: 'druid',
    label: 'Druid',
    archetype: 'clerical',
    description: 'Nature and elemental divine caster with resistance buffs and lore.',
    baseHp: 26,
    hpPerLevel: 6,
    baseMp: 24,
    mpPerLevel: 6,
    baseAttributes: { str: 11, int: 13, wis: 16, dex: 13, con: 13, cha: 13 },
    startingSkills: { bashing: 16, divineLore: 24, mapping: 18, linguistics: 16 },
    startingSpells: [1, 2, 5],
    allowedArmorWeight: 'light',
    canUseShield: true,
  },
  mage: {
    id: 'mage',
    label: 'Mage',
    archetype: 'arcane',
    description: 'Pure arcane caster: Fireball, Lightning, Earthquake, Marker & Teleport.',
    baseHp: 22,
    hpPerLevel: 5,
    baseMp: 34,
    mpPerLevel: 9,
    baseAttributes: { str: 9, int: 17, wis: 14, dex: 12, con: 10, cha: 12 },
    startingSkills: { arcaneLore: 28, linguistics: 20, dodging: 12, bashing: 10 },
    startingSpells: [10, 11, 12],
    allowedArmorWeight: 'light',
    canUseShield: false,
  },
  sorcerer: {
    id: 'sorcerer',
    label: 'Sorcerer',
    archetype: 'arcane',
    description: 'Offensive battle-caster with high MP reserves and Nuore efficiency.',
    baseHp: 24,
    hpPerLevel: 5,
    baseMp: 38,
    mpPerLevel: 10,
    baseAttributes: { str: 10, int: 16, wis: 12, dex: 13, con: 11, cha: 15 },
    startingSkills: { arcaneLore: 26, dodging: 14, piercing: 12, miningAppraisal: 14 },
    startingSpells: [10, 11, 13],
    allowedArmorWeight: 'light',
    canUseShield: false,
  },
  alchemist: {
    id: 'alchemist',
    label: 'Alchemist',
    archetype: 'arcane',
    description: 'Refines raw Nuore into Processed Nuore, brews/amplifies potions, and appraises gear.',
    baseHp: 25,
    hpPerLevel: 6,
    baseMp: 28,
    mpPerLevel: 7,
    baseAttributes: { str: 10, int: 16, wis: 14, dex: 13, con: 12, cha: 13 },
    startingSkills: { arcaneLore: 22, miningAppraisal: 28, merchantry: 20, linguistics: 16 },
    startingSpells: [10, 11],
    allowedArmorWeight: 'light',
    canUseShield: false,
  },
});

export interface DerivedHeroStats {
  readonly attackBonus: number;
  readonly weaponDamageMin: number;
  readonly weaponDamageMax: number;
  readonly defense: number;
  readonly initiative: number;
  readonly spellPower: number;
  readonly dodgeChance: number;
  readonly critChance: number;
  readonly trapDisarmChance: number;
  readonly maxCarryWeight: number;
  readonly miningYieldBonus: number;
  readonly merchantModifier: number;
}

export function rollAttributes(
  characterClass: CharacterClass,
  rng: () => number = Math.random,
): HeroAttributes {
  const base = CLASS_DEFINITIONS[characterClass].baseAttributes;
  const roll = (center: number): number => {
    const delta = Math.floor(rng() * 5) - 2; // -2..+2
    return Math.max(6, Math.min(18, center + delta));
  };
  return {
    str: roll(base.str),
    int: roll(base.int),
    wis: roll(base.wis),
    dex: roll(base.dex),
    con: roll(base.con),
    cha: roll(base.cha),
  };
}

export function createSkillsForClass(characterClass: CharacterClass): HeroSkills {
  const def = CLASS_DEFINITIONS[characterClass];
  const skills = {} as Record<SkillKey, number>;
  for (const key of SKILL_KEYS) {
    skills[key] = def.startingSkills[key] ?? 8;
  }
  return skills;
}

export function createCustomHero(opts: {
  id: string;
  name: string;
  gender: HeroGender;
  characterClass: CharacterClass;
  portraitId: string;
  attributes?: Partial<HeroAttributes>;
}): HeroState {
  const def = CLASS_DEFINITIONS[opts.characterClass];
  const attributes: HeroAttributes = {
    ...def.baseAttributes,
    ...opts.attributes,
  };
  const conBonus = Math.max(0, attributes.con - 12) * 2;
  const intWisBonus =
    def.archetype === 'arcane'
      ? Math.max(0, attributes.int - 12) * 2
      : def.archetype === 'clerical'
        ? Math.max(0, attributes.wis - 12) * 2
        : 0;

  const maxHp = def.baseHp + conBonus;
  const maxMp = def.baseMp > 0 ? def.baseMp + intWisBonus : 0;

  return {
    id: opts.id,
    name: opts.name.trim() || def.label,
    gender: opts.gender,
    characterClass: opts.characterClass,
    portraitId: opts.portraitId,
    level: 1,
    xp: 0,
    hp: maxHp,
    maxHp,
    mp: maxMp,
    maxMp,
    attributes,
    skills: createSkillsForClass(opts.characterClass),
    equipment: createEmptyEquipment(),
    backpack: [],
    knownSpellIds: [...def.startingSpells],
    statuses: [],
  };
}

export function createPrebuiltParty(): PartyState {
  return {
    heroes: [
      createCustomHero({
        id: 'hero-1',
        name: 'Aldric',
        gender: 'male',
        characterClass: 'fighter',
        portraitId: 'portrait-0',
      }),
      createCustomHero({
        id: 'hero-2',
        name: 'Lyra',
        gender: 'female',
        characterClass: 'cleric',
        portraitId: 'portrait-1',
      }),
      createCustomHero({
        id: 'hero-3',
        name: 'Kael',
        gender: 'male',
        characterClass: 'rogue',
        portraitId: 'portrait-2',
      }),
      createCustomHero({
        id: 'hero-4',
        name: 'Seraphina',
        gender: 'female',
        characterClass: 'mage',
        portraitId: 'portrait-3',
      }),
    ],
    activeHeroIndex: 0,
    gold: 300,
    food: 40,
    torches: 12,
    ore: createDefaultOreInventory(),
    processedNuore: 2,
    hasHorse: false,
    hasBoat: false,
    hasMineCart: false,
    hasMiningTools: true,
    ridingMineCart: false,
    sharedBackpack: [],
  };
}

/** XP required to reach `level` (level 1 = 0 XP, level 2 = 250, quadratic growth). */
export function xpForLevel(level: number): number {
  const lvl = Math.max(1, Math.floor(level));
  if (lvl <= 1) return 0;
  return Math.floor(125 * (lvl - 1) * lvl);
}

export function canLevelUp(hero: HeroState): boolean {
  return hero.xp >= xpForLevel(hero.level + 1);
}

export function levelUpHero(hero: HeroState): HeroState {
  if (!canLevelUp(hero)) return hero;
  const def = CLASS_DEFINITIONS[hero.characterClass];
  const hpGain = def.hpPerLevel + Math.max(0, Math.floor((hero.attributes.con - 10) / 2));
  const mpGain =
    def.mpPerLevel > 0
      ? def.mpPerLevel +
        Math.max(
          0,
          Math.floor(
            ((def.archetype === 'arcane' ? hero.attributes.int : hero.attributes.wis) - 10) / 2,
          ),
        )
      : 0;

  const nextSkills: HeroSkills = { ...hero.skills };
  for (const key of Object.keys(def.startingSkills) as SkillKey[]) {
    nextSkills[key] = Math.min(100, nextSkills[key] + 3);
  }

  return {
    ...hero,
    level: hero.level + 1,
    maxHp: hero.maxHp + hpGain,
    hp: hero.maxHp + hpGain,
    maxMp: hero.maxMp + mpGain,
    mp: hero.maxMp + mpGain,
    skills: nextSkills,
  };
}

export function computeSkillTrainCost(
  currentRank: number,
  difficulty: DifficultyMode,
  merchantry = 10,
): number {
  const rank = Math.max(0, Math.min(99, Math.floor(currentRank)));
  const base = difficulty === 'classic' ? 35 + rank * 12 : 45 + Math.floor(rank * 15 + rank * rank * 0.2);
  const discount = Math.min(0.25, Math.max(0, merchantry * 0.0025));
  return Math.max(15, Math.round(base * (1 - discount)));
}

export function trainHeroSkill(
  party: PartyState,
  heroIndex: number,
  skill: SkillKey,
  difficulty: DifficultyMode,
): { party: PartyState; trained: boolean; cost: number; message: string } {
  const hero = party.heroes[heroIndex];
  if (!hero) {
    return { party, trained: false, cost: 0, message: 'Invalid hero index.' };
  }
  const currentRank = hero.skills[skill];
  if (currentRank >= 100) {
    return { party, trained: false, cost: 0, message: `${hero.name} has already mastered ${skill}.` };
  }
  const cost = computeSkillTrainCost(currentRank, difficulty, hero.skills.merchantry);
  if (party.gold < cost) {
    return {
      party,
      trained: false,
      cost,
      message: `Need ${cost} gold to train ${skill} (have ${party.gold}).`,
    };
  }

  const nextHeroes = party.heroes.map((h, idx) =>
    idx === heroIndex
      ? {
          ...h,
          skills: { ...h.skills, [skill]: Math.min(100, currentRank + 5) },
        }
      : h,
  );

  return {
    party: { ...party, gold: party.gold - cost, heroes: nextHeroes },
    trained: true,
    cost,
    message: `${hero.name} trained ${skill} to rank ${Math.min(100, currentRank + 5)} for ${cost} gold.`,
  };
}

export function computeHeroDerivedStats(hero: HeroState): DerivedHeroStats {
  const mainHand = hero.equipment.mainHand;
  const offHand = hero.equipment.offHand;
  const body = hero.equipment.body;
  const helm = hero.equipment.helm;
  const boots = hero.equipment.boots;
  const cloak = hero.equipment.cloak;
  const ring = hero.equipment.ring;
  const amulet = hero.equipment.amulet;

  const enhanceBonus = mainHand && mainHand.durability > 0 ? mainHand.enhancement * 3 : 0;
  const strBonus = Math.floor((hero.attributes.str - 10) / 2);
  const dexBonus = Math.floor((hero.attributes.dex - 10) / 2);
  const bestMeleeSkill = Math.max(hero.skills.slashing, hero.skills.bashing, hero.skills.piercing);

  const weaponBaseMin = mainHand && mainHand.durability > 0 ? 5 + mainHand.enhancement * 2 : 2;
  const weaponBaseMax = mainHand && mainHand.durability > 0 ? 11 + mainHand.enhancement * 3 : 5;

  const armorPieces = [offHand, body, helm, boots, cloak, ring, amulet];
  let armorDefense = 0;
  for (const piece of armorPieces) {
    if (piece && piece.durability > 0) {
      armorDefense += 2 + piece.enhancement * 2;
    }
  }

  const archetype = CLASS_ARCHETYPES[hero.characterClass];
  const spellAttr = archetype === 'arcane' ? hero.attributes.int : hero.attributes.wis;
  const spellSkill = archetype === 'arcane' ? hero.skills.arcaneLore : hero.skills.divineLore;

  return {
    attackBonus: 10 + strBonus + Math.floor(bestMeleeSkill / 4) + enhanceBonus + hero.level,
    weaponDamageMin: Math.max(1, weaponBaseMin + strBonus),
    weaponDamageMax: Math.max(2, weaponBaseMax + strBonus + Math.floor(bestMeleeSkill / 10)),
    defense: 6 + dexBonus + armorDefense + Math.floor(hero.skills.shieldParry / 6),
    initiative: hero.attributes.dex + Math.floor(hero.skills.dodging / 8) + hero.level,
    spellPower: Math.max(1, Math.floor((spellAttr + spellSkill) / 4) + hero.level),
    dodgeChance: Math.min(0.45, 0.04 + hero.attributes.dex * 0.008 + hero.skills.dodging * 0.003),
    critChance: Math.min(
      0.35,
      0.05 + (hero.characterClass === 'rogue' ? 0.08 : 0) + hero.skills.piercing * 0.002,
    ),
    trapDisarmChance: Math.min(
      0.95,
      0.2 + hero.skills.lockpickingTraps * 0.008 + hero.attributes.dex * 0.01,
    ),
    maxCarryWeight: 40 + hero.attributes.str * 5,
    miningYieldBonus: 1 + Math.floor(hero.skills.miningAppraisal / 25),
    merchantModifier: Math.min(0.25, hero.skills.merchantry * 0.0025 + hero.attributes.cha * 0.003),
  };
}

export function validateAttributeBudget(
  attrs: HeroAttributes,
  minPerStat = 6,
  maxPerStat = 18,
): boolean {
  for (const key of ATTRIBUTE_KEYS) {
    const val = attrs[key];
    if (!Number.isInteger(val) || val < minPerStat || val > maxPerStat) {
      return false;
    }
  }
  return true;
}

export { CHARACTER_CLASSES };
