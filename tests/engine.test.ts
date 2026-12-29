import { describe, expect, it } from 'vitest';
import {
  CLASS_DEFINITIONS,
  canLevelUp,
  computeHeroDerivedStats,
  computeSkillTrainCost,
  createCustomHero,
  createPrebuiltParty,
  levelUpHero,
  rollAttributes,
  trainHeroSkill,
  validateAttributeBudget,
  xpForLevel,
} from '../src/engine/stats-and-skills';
import {
  applyDurabilityWear,
  canHeroEquipItem,
  computeEnhanceCost,
  computeHeroEncumbrance,
  computeRepairCost,
  createItemInstance,
  enhanceItem,
  equipBackpackItem,
  isItemBroken,
  repairItem,
  unequipSlot,
} from '../src/engine/inventory-smithing';
import { CHARACTER_CLASSES, EQUIP_SLOTS, SKILL_KEYS } from '../src/engine/types';

describe('Task 2.1: Unified 4-Hero RPG Stats, Skills, Paperdoll & Smithing (tests/engine.test.ts)', () => {
  it('defines all 9 classes, 6 attributes, and 13 skills with valid rolled budgets', () => {
    expect(CHARACTER_CLASSES).toHaveLength(9);
    expect(SKILL_KEYS).toHaveLength(13);
    expect(EQUIP_SLOTS).toHaveLength(10);

    for (const cls of CHARACTER_CLASSES) {
      const def = CLASS_DEFINITIONS[cls];
      expect(def.id).toBe(cls);
      const rolled = rollAttributes(cls, () => 0.5);
      expect(validateAttributeBudget(rolled)).toBe(true);

      const hero = createCustomHero({
        id: `test-${cls}`,
        name: def.label,
        gender: 'neutral',
        characterClass: cls,
        portraitId: 'portrait-0',
        attributes: rolled,
      });
      expect(hero.maxHp).toBeGreaterThan(0);
      expect(hero.hp).toBe(hero.maxHp);
      for (const sk of SKILL_KEYS) {
        expect(hero.skills[sk]).toBeGreaterThanOrEqual(8);
      }
    }
  });

  it('advances hero levels via XP curve and trains skills with gold validation', () => {
    const party = createPrebuiltParty();
    const fighter = party.heroes[0]!;
    expect(canLevelUp(fighter)).toBe(false);

    const readyHero = { ...fighter, xp: xpForLevel(2) };
    expect(canLevelUp(readyHero)).toBe(true);
    const leveled = levelUpHero(readyHero);
    expect(leveled.level).toBe(2);
    expect(leveled.maxHp).toBeGreaterThan(fighter.maxHp);
    expect(leveled.skills.slashing).toBeGreaterThan(fighter.skills.slashing);

    const costClassic = computeSkillTrainCost(20, 'classic', 10);
    const costModern = computeSkillTrainCost(20, 'modern', 10);
    expect(costModern).toBeGreaterThan(costClassic);

    const brokeRes = trainHeroSkill({ ...party, gold: 10 }, 0, 'slashing', 'modern');
    expect(brokeRes.trained).toBe(false);

    const fundedParty = { ...party, gold: 1000 };
    const trainRes = trainHeroSkill(fundedParty, 0, 'slashing', 'modern');
    expect(trainRes.trained).toBe(true);
    expect(trainRes.party.gold).toBe(fundedParty.gold - trainRes.cost);
    expect(trainRes.party.heroes[0]!.skills.slashing).toBe(fighter.skills.slashing + 5);
  });

  it('enforces class equipment restrictions, 10-slot paperdoll swap, and minecart zero-ore encumbrance', () => {
    const party = createPrebuiltParty();
    const fighter = party.heroes[0]!;
    const mage = party.heroes[3]!;

    const plate = createItemInstance(22); // Heavy plate
    const shield = createItemInstance(10);
    const sword = createItemInstance(1);

    expect(canHeroEquipItem(fighter.characterClass, plate).allowed).toBe(true);
    expect(canHeroEquipItem(mage.characterClass, plate).allowed).toBe(false);
    expect(canHeroEquipItem(mage.characterClass, shield).allowed).toBe(false);

    const fighterWithGear = { ...fighter, backpack: [sword, plate] };
    const eq1 = equipBackpackItem(fighterWithGear, 0);
    expect(eq1.equipped).toBe(true);
    expect(eq1.hero.equipment.mainHand?.itemId).toBe(1);

    const statsBefore = computeHeroDerivedStats(fighter);
    const statsAfter = computeHeroDerivedStats(eq1.hero);
    expect(statsAfter.weaponDamageMax).toBeGreaterThan(statsBefore.weaponDamageMax);

    const un = unequipSlot(eq1.hero, 'mainHand');
    expect(un.unequipped).toBe(true);
    expect(un.hero.equipment.mainHand).toBeNull();

    // Ore encumbrance drops to 0 while riding Mine Cart
    const oreParty = {
      ...party,
      ore: { ...party.ore, iron: 40, gold: 20 },
      ridingMineCart: false,
    };
    const encWalking = computeHeroEncumbrance(fighter, oreParty);
    const encCart = computeHeroEncumbrance(fighter, { ...oreParty, ridingMineCart: true });
    expect(encWalking.oreWeight).toBeGreaterThan(0);
    expect(encCart.oreWeight).toBe(0);
    expect(encCart.currentWeight).toBeLessThan(encWalking.currentWeight);
  });

  it('handles item durability wear, breakage, smith repair, and +1..+5 enhancement pricing (Classic vs Rebalanced)', () => {
    const sword = createItemInstance(1);
    const worn = applyDurabilityWear(sword, 30);
    expect(worn.durability).toBe(sword.maxDurability - 30);
    expect(isItemBroken(worn)).toBe(false);

    const broken = applyDurabilityWear(worn, 999);
    expect(broken.durability).toBe(0);
    expect(isItemBroken(broken)).toBe(true);

    const richParty = { ...createPrebuiltParty(), gold: 20000 };
    const repCost = computeRepairCost(broken, 'modern', 10);
    expect(repCost).toBeGreaterThan(0);
    const repaired = repairItem(richParty, broken, 'modern', 10);
    expect(repaired.repaired).toBe(true);
    expect(repaired.item.durability).toBe(broken.maxDurability);

    // +1..+5 smith enhancement pricing scales steeper in Rebalanced ('modern') than Classic
    let curItem = repaired.item;
    let curParty = repaired.party;
    for (let target = 1; target <= 5; target += 1) {
      const classicCost = computeEnhanceCost(curItem, 'classic', 10);
      const modernCost = computeEnhanceCost(curItem, 'modern', 10);
      expect(modernCost).toBeGreaterThan(classicCost);
      const res = enhanceItem(curParty, curItem, 'modern', 10);
      expect(res.enhanced).toBe(true);
      expect(res.item.enhancement).toBe(target);
      curItem = res.item;
      curParty = res.party;
    }

    // Cannot enhance beyond +5
    const capped = enhanceItem(curParty, curItem, 'modern', 10);
    expect(capped.enhanced).toBe(false);
  });
});
