import {
  EQUIP_SLOTS,
  ORE_TYPES,
  type CharacterClass,
  type DifficultyMode,
  type EquipSlot,
  type HeroState,
  type ItemInstance,
  type PartyState,
} from './types';
import { CLASS_DEFINITIONS, computeHeroDerivedStats } from './stats-and-skills';

export type ItemCategory = 'weapon' | 'ranged' | 'ammo' | 'armor' | 'shield' | 'accessory' | 'potion' | 'scroll' | 'key';

export interface ItemTemplate {
  readonly itemId: number;
  readonly name: string;
  readonly category: ItemCategory;
  readonly slot?: EquipSlot;
  readonly weight: number;
  readonly baseValue: number;
  readonly maxDurability: number;
  readonly armorWeight?: 'light' | 'medium' | 'heavy';
  readonly damageBonus?: number;
  readonly defenseBonus?: number;
  readonly potionKind?: 'heal' | 'mana' | 'poison' | 'acid';
  readonly spellId?: number;
}

export const ITEM_CATALOG: Readonly<Record<number, ItemTemplate>> = Object.freeze({
  1: { itemId: 1, name: 'Iron Longsword', category: 'weapon', slot: 'mainHand', weight: 6, baseValue: 90, maxDurability: 60, damageBonus: 6 },
  2: { itemId: 2, name: 'Steel Battleaxe', category: 'weapon', slot: 'mainHand', weight: 9, baseValue: 160, maxDurability: 70, damageBonus: 9 },
  3: { itemId: 3, name: 'War Mace', category: 'weapon', slot: 'mainHand', weight: 7, baseValue: 110, maxDurability: 65, damageBonus: 7 },
  4: { itemId: 4, name: 'Rogue Dagger', category: 'weapon', slot: 'mainHand', weight: 2, baseValue: 65, maxDurability: 50, damageBonus: 5 },
  5: { itemId: 5, name: 'Oak Quarterstaff', category: 'weapon', slot: 'mainHand', weight: 4, baseValue: 55, maxDurability: 55, damageBonus: 4 },
  10: { itemId: 10, name: 'Wooden Kite Shield', category: 'shield', slot: 'offHand', weight: 6, baseValue: 80, maxDurability: 60, defenseBonus: 4 },
  11: { itemId: 11, name: 'Iron Tower Shield', category: 'shield', slot: 'offHand', weight: 10, baseValue: 180, maxDurability: 80, armorWeight: 'heavy', defenseBonus: 7 },
  15: { itemId: 15, name: 'Hunter Shortbow', category: 'ranged', slot: 'ranged', weight: 4, baseValue: 120, maxDurability: 55, damageBonus: 6 },
  16: { itemId: 16, name: 'Iron Arrows (20)', category: 'ammo', slot: 'ammo', weight: 2, baseValue: 25, maxDurability: 20, damageBonus: 2 },
  20: { itemId: 20, name: 'Leather Jerkin', category: 'armor', slot: 'body', weight: 6, baseValue: 75, maxDurability: 55, armorWeight: 'light', defenseBonus: 4 },
  21: { itemId: 21, name: 'Chainmail Hauberk', category: 'armor', slot: 'body', weight: 14, baseValue: 210, maxDurability: 75, armorWeight: 'medium', defenseBonus: 8 },
  22: { itemId: 22, name: 'Plate Cuirass', category: 'armor', slot: 'body', weight: 22, baseValue: 420, maxDurability: 95, armorWeight: 'heavy', defenseBonus: 13 },
  25: { itemId: 25, name: 'Steel Helm', category: 'armor', slot: 'helm', weight: 4, baseValue: 95, maxDurability: 65, armorWeight: 'medium', defenseBonus: 3 },
  26: { itemId: 26, name: 'Traveler Boots', category: 'armor', slot: 'boots', weight: 3, baseValue: 60, maxDurability: 60, armorWeight: 'light', defenseBonus: 2 },
  27: { itemId: 27, name: 'Ranger Cloak', category: 'armor', slot: 'cloak', weight: 2, baseValue: 85, maxDurability: 50, armorWeight: 'light', defenseBonus: 2 },
  30: { itemId: 30, name: 'Ring of Protection', category: 'accessory', slot: 'ring', weight: 0.5, baseValue: 350, maxDurability: 100, defenseBonus: 5 },
  31: { itemId: 31, name: 'Amulet of Anatolay', category: 'accessory', slot: 'amulet', weight: 0.5, baseValue: 500, maxDurability: 100, defenseBonus: 4 },
  40: { itemId: 40, name: 'White Healing Potion', category: 'potion', weight: 1, baseValue: 45, maxDurability: 1, potionKind: 'heal' },
  41: { itemId: 41, name: 'Purple Mana Potion', category: 'potion', weight: 1, baseValue: 55, maxDurability: 1, potionKind: 'mana' },
  42: { itemId: 42, name: 'Silver Poison Flask', category: 'potion', weight: 1, baseValue: 60, maxDurability: 1, potionKind: 'poison' },
  43: { itemId: 43, name: 'Gold Acid Flask', category: 'potion', weight: 1, baseValue: 75, maxDurability: 1, potionKind: 'acid' },
  50: { itemId: 50, name: 'Scroll of Fireball', category: 'scroll', weight: 0.5, baseValue: 180, maxDurability: 1, spellId: 11 },
  51: { itemId: 51, name: 'Scroll of Safe Chest Open', category: 'scroll', weight: 0.5, baseValue: 140, maxDurability: 1, spellId: 4 },
  60: { itemId: 60, name: 'Mining Tools', category: 'key', weight: 5, baseValue: 120, maxDurability: 100 },
  61: { itemId: 61, name: 'Mine Cart', category: 'key', weight: 0, baseValue: 350, maxDurability: 100 },
  62: { itemId: 62, name: 'Deed to a Horse', category: 'key', weight: 0, baseValue: 400, maxDurability: 100 },
  63: { itemId: 63, name: 'Magical Horse Shoe', category: 'key', weight: 1, baseValue: 600, maxDurability: 100 },
  64: { itemId: 64, name: 'Ferry Boat Charter', category: 'key', weight: 0, baseValue: 250, maxDurability: 100 },
  70: { itemId: 70, name: "Bailey's Flail", category: 'weapon', slot: 'mainHand', weight: 7, baseValue: 260, maxDurability: 80, damageBonus: 10 },
  71: { itemId: 71, name: 'New Devon Peace Treaty', category: 'key', weight: 0, baseValue: 0, maxDurability: 100 },
  72: { itemId: 72, name: "Olga's Masterwork Painting", category: 'key', weight: 2, baseValue: 0, maxDurability: 100 },
  73: { itemId: 73, name: 'Orb of Zamora', category: 'key', weight: 3, baseValue: 5000, maxDurability: 100 },
});

export function createItemInstance(
  itemId: number,
  opts?: { quantity?: number; enhancement?: 0 | 1 | 2 | 3 | 4 | 5; identified?: boolean },
): ItemInstance {
  const tpl = ITEM_CATALOG[itemId];
  return {
    itemId,
    name: tpl?.name ?? `Item #${itemId}`,
    quantity: opts?.quantity ?? 1,
    enhancement: opts?.enhancement ?? 0,
    durability: tpl?.maxDurability ?? 50,
    maxDurability: tpl?.maxDurability ?? 50,
    identified: opts?.identified ?? true,
  };
}

const ARMOR_WEIGHT_RANK: Readonly<Record<'light' | 'medium' | 'heavy', number>> = {
  light: 1,
  medium: 2,
  heavy: 3,
};

export function canHeroEquipItem(
  characterClass: CharacterClass,
  item: ItemInstance,
): { allowed: boolean; slot: EquipSlot | null; reason?: string } {
  const tpl = ITEM_CATALOG[item.itemId];
  if (!tpl || !tpl.slot) {
    return { allowed: false, slot: null, reason: `${item.name} is not equippable.` };
  }
  const classDef = CLASS_DEFINITIONS[characterClass];
  if (tpl.category === 'shield' && !classDef.canUseShield) {
    return { allowed: false, slot: tpl.slot, reason: `${classDef.label} cannot equip shields.` };
  }
  if (tpl.armorWeight) {
    if (ARMOR_WEIGHT_RANK[tpl.armorWeight] > ARMOR_WEIGHT_RANK[classDef.allowedArmorWeight]) {
      return {
        allowed: false,
        slot: tpl.slot,
        reason: `${classDef.label} cannot wear ${tpl.armorWeight} armor.`,
      };
    }
  }
  return { allowed: true, slot: tpl.slot };
}

export function equipBackpackItem(
  hero: HeroState,
  backpackIndex: number,
): { hero: HeroState; equipped: boolean; message: string } {
  const item = hero.backpack[backpackIndex];
  if (!item) {
    return { hero, equipped: false, message: 'No item at that backpack slot.' };
  }
  const check = canHeroEquipItem(hero.characterClass, item);
  if (!check.allowed || !check.slot) {
    return { hero, equipped: false, message: check.reason ?? 'Cannot equip item.' };
  }

  const slot = check.slot;
  const previous = hero.equipment[slot];
  const nextBackpack = hero.backpack.filter((_, i) => i !== backpackIndex);
  if (previous) {
    nextBackpack.push(previous);
  }

  return {
    hero: {
      ...hero,
      equipment: { ...hero.equipment, [slot]: item },
      backpack: nextBackpack,
    },
    equipped: true,
    message: `${hero.name} equipped ${item.name} (${slot}).`,
  };
}

export function unequipSlot(
  hero: HeroState,
  slot: EquipSlot,
): { hero: HeroState; unequipped: boolean; message: string } {
  const current = hero.equipment[slot];
  if (!current) {
    return { hero, unequipped: false, message: `Nothing equipped in ${slot}.` };
  }
  return {
    hero: {
      ...hero,
      equipment: { ...hero.equipment, [slot]: null },
      backpack: [...hero.backpack, current],
    },
    unequipped: true,
    message: `${hero.name} unequipped ${current.name}.`,
  };
}

export interface EncumbranceSummary {
  readonly currentWeight: number;
  readonly maxWeight: number;
  readonly oreWeight: number;
  readonly overencumbered: boolean;
  readonly speedPenalty: number;
}

export function computeHeroEncumbrance(
  hero: HeroState,
  party: PartyState,
): EncumbranceSummary {
  const derived = computeHeroDerivedStats(hero);
  let itemWeight = 0;

  for (const slot of EQUIP_SLOTS) {
    const item = hero.equipment[slot];
    if (item) {
      itemWeight += (ITEM_CATALOG[item.itemId]?.weight ?? 2) * Math.max(1, item.quantity);
    }
  }
  for (const item of hero.backpack) {
    itemWeight += (ITEM_CATALOG[item.itemId]?.weight ?? 2) * Math.max(1, item.quantity);
  }

  // Riding a mine cart waives all ore encumbrance (Book I signature mechanic)
  let totalOreUnits = 0;
  for (const oreType of ORE_TYPES) {
    totalOreUnits += party.ore[oreType];
  }
  const oreWeight = party.ridingMineCart ? 0 : (totalOreUnits * 2) / Math.max(1, party.heroes.length);
  const currentWeight = Math.round((itemWeight + oreWeight) * 10) / 10;
  const overencumbered = currentWeight > derived.maxCarryWeight;

  return {
    currentWeight,
    maxWeight: derived.maxCarryWeight,
    oreWeight: Math.round(oreWeight * 10) / 10,
    overencumbered,
    speedPenalty: overencumbered ? 0.75 : 1.0,
  };
}

export function applyDurabilityWear(item: ItemInstance, wear = 1): ItemInstance {
  const next = Math.max(0, item.durability - Math.max(0, Math.floor(wear)));
  return { ...item, durability: next };
}

export function isItemBroken(item: ItemInstance): boolean {
  return item.durability <= 0;
}

export function computeRepairCost(
  item: ItemInstance,
  difficulty: DifficultyMode,
  merchantry = 10,
): number {
  const missing = Math.max(0, item.maxDurability - item.durability);
  if (missing === 0) return 0;
  const tpl = ITEM_CATALOG[item.itemId];
  const baseUnit = Math.max(2, Math.round(((tpl?.baseValue ?? 80) / Math.max(1, item.maxDurability)) * 0.6));
  const diffMult = difficulty === 'classic' ? 1.0 : 1.15;
  const discount = Math.min(0.25, merchantry * 0.0025);
  return Math.max(5, Math.round(missing * baseUnit * diffMult * (1 - discount)));
}

export function repairItem(
  party: PartyState,
  item: ItemInstance,
  difficulty: DifficultyMode,
  merchantry = 10,
): { party: PartyState; item: ItemInstance; repaired: boolean; cost: number; message: string } {
  const cost = computeRepairCost(item, difficulty, merchantry);
  if (cost === 0) {
    return { party, item, repaired: false, cost: 0, message: `${item.name} is already at full durability.` };
  }
  if (party.gold < cost) {
    return { party, item, repaired: false, cost, message: `Need ${cost} gold to repair ${item.name}.` };
  }
  return {
    party: { ...party, gold: party.gold - cost },
    item: { ...item, durability: item.maxDurability },
    repaired: true,
    cost,
    message: `Repaired ${item.name} to ${item.maxDurability}/${item.maxDurability} for ${cost} gold.`,
  };
}

/**
 * Computes smithing enhancement cost from current level (0..4) -> next level (+1..+5).
 * Classic 1994 uses flatter pricing; Rebalanced scales steeply at +3..+5 to prevent mid-game gold inflation.
 */
export function computeEnhanceCost(
  item: ItemInstance,
  difficulty: DifficultyMode,
  merchantry = 10,
): number {
  if (item.enhancement >= 5) return 0;
  const targetLevel = item.enhancement + 1;
  const tpl = ITEM_CATALOG[item.itemId];
  const baseVal = tpl?.baseValue ?? 100;
  const classicTable = [0, 150, 320, 580, 950, 1400] as const;
  const modernTable = [0, 180, 450, 1100, 2400, 4800] as const;
  const tableVal = (difficulty === 'classic' ? classicTable[targetLevel] : modernTable[targetLevel]) ?? 500;
  const raw = tableVal + Math.round(baseVal * 0.4 * targetLevel);
  const discount = Math.min(0.25, merchantry * 0.0025);
  return Math.max(50, Math.round(raw * (1 - discount)));
}

export function enhanceItem(
  party: PartyState,
  item: ItemInstance,
  difficulty: DifficultyMode,
  merchantry = 10,
): { party: PartyState; item: ItemInstance; enhanced: boolean; cost: number; message: string } {
  if (item.enhancement >= 5) {
    return { party, item, enhanced: false, cost: 0, message: `${item.name} is already at maximum +5 enhancement.` };
  }
  const tpl = ITEM_CATALOG[item.itemId];
  if (!tpl || !tpl.slot) {
    return { party, item, enhanced: false, cost: 0, message: `${item.name} cannot be enhanced at a smithy.` };
  }
  const cost = computeEnhanceCost(item, difficulty, merchantry);
  if (party.gold < cost) {
    return {
      party,
      item,
      enhanced: false,
      cost,
      message: `Need ${cost} gold to forge ${item.name} to +${item.enhancement + 1}.`,
    };
  }
  const nextEnh = (item.enhancement + 1) as 1 | 2 | 3 | 4 | 5;
  const nextMaxDur = item.maxDurability + 10;
  return {
    party: { ...party, gold: party.gold - cost },
    item: {
      ...item,
      enhancement: nextEnh,
      maxDurability: nextMaxDur,
      durability: nextMaxDur,
    },
    enhanced: true,
    cost,
    message: `Enhanced ${item.name} to +${nextEnh} for ${cost} gold!`,
  };
}
