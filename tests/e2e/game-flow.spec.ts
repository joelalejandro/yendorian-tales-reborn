import { expect, test } from '@playwright/test';

test.describe('Phase 2 — Book I Complete Playable Campaign E2E Flow', () => {
  test('customizes a 4-hero party, explores Book I, uses hybrid dialogue, automap pins, journal, and turn-based combat', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page.getByTestId('tome-launcher')).toBeVisible();

    // 1. Open Party Creator, roll stats, and launch Book I with a customized party
    await page.getByTestId('open-party-creator-btn').click();
    await expect(page.getByTestId('party-creator-dialog')).toBeVisible();
    await page.getByTestId('creator-roll-btn').click();
    await page.getByTestId('party-creator-start-btn').click();

    // Wait for Book I 3D world to load
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'world', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book1');
    await expect(page.getByTestId('hud-nuore-badge')).toBeVisible();

    // 2. Hybrid Keyword Dialogue (clickable chips + free-text secret keyword)
    await page.getByTestId('hud-talk-btn').click();
    await expect(page.getByTestId('dialogue-panel')).toBeVisible();
    await page.getByTestId('dialogue-topic-governor').click();
    await expect(page.getByTestId('dialogue-transcript')).toContainText('Governor of Saccate');

    // Type free-text keyword NUORE to auto-log a clue into Journal
    await page.getByTestId('dialogue-input').fill('nuore');
    await page.getByTestId('dialogue-ask-btn').click();
    await expect(page.getByTestId('dialogue-transcript')).toContainText('Processed Nuore');
    await page.getByTestId('dialogue-close-btn').click();

    // 3. Verify auto-logged quest & clue in Quest Journal
    await page.getByTestId('hud-journal-btn').click();
    await expect(page.getByTestId('journal-panel')).toBeVisible();
    await expect(page.getByTestId('quest-milestone-saccate_briefing')).toHaveClass(/is-done/);
    await expect(page.getByTestId('journal-entries-list')).toContainText('Nuore');
    await page.keyboard.press('Escape');

    // 4. Verify Automap & persistent custom pin
    await page.getByTestId('hud-map-btn').click();
    await expect(page.getByTestId('automap-panel')).toBeVisible();
    await page.getByTestId('automap-pin-input').fill('Saccate Gate');
    await page.getByTestId('automap-add-pin-btn').click();
    await expect(page.getByTestId('automap-pin-list')).toContainText('Saccate Gate');
    await page.keyboard.press('Escape');

    // 5. Verify 10-slot Equipment Paperdoll in Party Inventory
    await page.getByTestId('hud-inventory-btn').click();
    await expect(page.getByTestId('overlay-inventory')).toBeVisible();
    await expect(page.getByTestId('party-paperdoll')).toBeVisible();
    await page.keyboard.press('Escape');

    // 6. Turn-based Combat Encounter -> Instant Speed -> Repeat Round -> Loot Chest
    await page.getByTestId('hud-battle-btn').click();
    await expect(page.getByTestId('combat-overlay')).toBeVisible();
    await page.getByTestId('combat-speed-instant').click();

    for (let round = 0; round < 8; round += 1) {
      const status = await page.getByTestId('combat-overlay').getAttribute('data-combat-status');
      if (status !== 'active') break;
      await page.getByTestId('combat-repeat-btn').click();
    }

    const finalStatus = await page.getByTestId('combat-overlay').getAttribute('data-combat-status');
    expect(['victory', 'fled', 'defeat']).toContain(finalStatus);

    if (finalStatus === 'victory') {
      const chest = page.getByTestId('combat-loot-chest');
      if (await chest.isVisible()) {
        const safeBtn = page.getByTestId('chest-safe-open-btn');
        if (await safeBtn.isVisible()) {
          await safeBtn.click();
        } else {
          await page.getByTestId('chest-force-btn').click();
        }
      }
    }

    await page.getByTestId('combat-continue-btn').click();
    await expect(page.getByTestId('combat-overlay')).toBeHidden();
    expect(errors).toEqual([]);
  });
});
