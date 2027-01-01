import { expect, test } from '@playwright/test';

test.describe('Phase 3 — Chapter 2 Authentic Spatial Port Hope Governor, Bitmask Dialogue & Cutscenes E2E', () => {
  test('imports a Book I PartyChronicle into Port Hope, walks through the 3D door to Governor (165,36), verifies progression-gated topics, and plays cutscene', async ({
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

    // 2. Verify Chapter 2 Port Hope 3D world loaded at (173, 36) facing West without debug buttons
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'world', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book2');
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-map-id', 'book2:world');
    await expect(page.getByTestId('hud-talk-btn')).toHaveCount(0);
    await expect(page.getByTestId('hud-battle-btn')).toHaveCount(0);

    // Enable Classic Instant Step so grid walking in E2E is immediate and deterministic
    await page.getByTestId('hud-settings-btn').click();
    await page.getByTestId('setting-classic-step').check();
    await page.getByTestId('settings-dialog-close').click();

    // Click the active hero portrait to open the carved-stone Character Sheet (screen_03 layout)
    await page.getByTestId('hud-hero-0').click();
    await expect(page.getByTestId('party-paperdoll')).toBeVisible();
    await expect(page.getByTestId('party-paperdoll')).toContainText('LEVEL');
    await expect(page.getByTestId('party-paperdoll')).toContainText('2');
    await page.keyboard.press('Escape');

    // 3. Walk West from (173, 36) -> (172, 36), open the Governor's Hall door at (171, 36),
    // and walk straight up to the Governor's oak table at (165, 36) (0x1000 spatial NPC cell)
    await page.keyboard.press('KeyW'); // (172, 36)
    await page.getByTestId('hud-interact-btn').click(); // Opens wooden door at (171, 36)
    for (let step = 0; step < 7; step += 1) {
      await page.keyboard.press('KeyW'); // (171,36) -> ... -> (165,36)
    }

    // 4. Verify 1:1 yendor2-6.png wood-and-rope DialogueModal: no NPC selector, exact 3 initial topics
    await expect(page.getByTestId('dialogue-panel')).toBeVisible();
    await expect(page.getByTestId('dialogue-panel')).toHaveAttribute('data-portrait-id', '185');
    await expect(page.getByTestId('dialogue-npc-select')).toHaveCount(0);
    await expect(page.getByTestId('dialogue-transcript')).toContainText(
      'GOVERNOR IS VERY CONCERNED',
    );

    const initialTopics = await page.locator('.dos-keyword-btn').allInnerTexts();
    expect(initialTopics.map((t) => t.trim())).toEqual(['BLACKWING', 'PORT HOPE', 'BYE']);

    // Selecting BLACKWING consumes BLACKWING and unlocks NUORE + BATS
    await page.getByTestId('dialogue-topic-blackwing').click();
    await expect(page.getByTestId('dialogue-transcript')).toContainText(
      'LARGE QUANTITIES OF NUORE',
    );
    const unlockedTopics = await page.locator('.dos-keyword-btn').allInnerTexts();
    expect(unlockedTopics.map((t) => t.trim())).toEqual(['NUORE', 'BATS', 'PORT HOPE', 'BYE']);

    // Selecting BYE clears the DOS topic bitmask to 0 and automatically closes the modal
    await page.getByTestId('dialogue-topic-bye').click();
    await expect(page.getByTestId('dialogue-panel')).toBeHidden();

    // 5. Return to Tome and verify Chapter 2 voiced & subtitled intro cutscene
    await page.getByTestId('return-to-tome-btn').click();
    await expect(page.getByTestId('tome-launcher')).toBeVisible();
    await page.getByTestId('cutscene-book2').click();
    await expect(page.getByTestId('cutscene-player')).toBeVisible();
    await expect(page.getByTestId('cutscene-image')).toBeVisible();
    await page.getByTestId('cutscene-skip-btn').click();

    expect(errors).toEqual([]);
  });
});
