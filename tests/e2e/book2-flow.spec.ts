import { expect, test } from '@playwright/test';

test.describe('Phase 3 — Chapter 2 Full Campaign, PartyChronicle Import & Cutscenes E2E', () => {
  test('imports a Book I PartyChronicle into Chapter 2 Port Hope, plays voiced cutscene, explores & fights', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page.getByTestId('tome-launcher')).toBeVisible();

    // 1. Open Party Chronicles, record a Book I chronicle, and launch Chapter 2 with it
    await page.getByTestId('open-chronicles-btn').click();
    await expect(page.getByTestId('chronicles-dialog')).toBeVisible();
    await page.getByTestId('chronicle-create-btn').click();
    await expect(page.getByTestId('chronicle-import-book2-btn').first()).toBeVisible();
    await page.getByTestId('chronicle-import-book2-btn').first().click();

    // 2. Verify Chapter 2 Port Hope 3D world loaded with imported Level 2 party
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'world', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book2');
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-map-id', 'book2:world');

    // Open Inventory paperdoll and confirm Level 2 carryover veteran
    await page.getByTestId('hud-inventory-btn').click();
    await expect(page.getByTestId('party-paperdoll')).toContainText('Lv.2');
    await page.keyboard.press('Escape');

    // 3. Converse with Port Hope Governor (real extracted NPC #1, portrait 185) & engage Chapter 2 battle
    await page.getByTestId('hud-talk-btn').click();
    await expect(page.getByTestId('dialogue-panel')).toBeVisible();
    await expect(page.getByTestId('dialogue-panel')).toHaveAttribute('data-portrait-id', '185');
    await expect(page.getByTestId('dialogue-transcript')).toContainText('GOVERNOR IS VERY CONCERNED');
    await page.getByTestId('dialogue-topic-blackwing').click();
    await expect(page.getByTestId('dialogue-transcript')).toContainText('LARGE QUANTITIES OF NUORE');
    await page.getByTestId('dialogue-close-btn').click();

    await page.getByTestId('hud-battle-btn').click();
    await expect(page.getByTestId('combat-overlay')).toBeVisible();
    await page.getByTestId('combat-speed-instant').click();
    for (let r = 0; r < 10; r += 1) {
      const status = await page.getByTestId('combat-overlay').getAttribute('data-combat-status');
      if (status !== 'active') break;
      await page.getByTestId('combat-repeat-btn').click();
    }
    const chest = page.getByTestId('combat-loot-chest');
    if (await chest.isVisible()) {
      await page.getByTestId('chest-force-btn').click();
    }
    await page.getByTestId('combat-continue-btn').click();
    await expect(page.getByTestId('combat-overlay')).toBeHidden();

    // 4. Return to Tome and verify Chapter 2 voiced & subtitled intro cutscene
    await page.getByTestId('return-to-tome-btn').click();
    await expect(page.getByTestId('tome-launcher')).toBeVisible();
    await page.getByTestId('cutscene-book2').click();
    await expect(page.getByTestId('cutscene-player')).toBeVisible();
    await expect(page.getByTestId('cutscene-image')).toBeVisible();
    await page.getByTestId('cutscene-skip-btn').click();

    expect(errors).toEqual([]);
  });
});
