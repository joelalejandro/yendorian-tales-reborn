import { expect, test } from '@playwright/test';

test.describe('Phase 2 — Book I Complete Playable Campaign Spatial E2E Flow', () => {
  test('customizes a 4-hero party, fights overworld monster spatially, enters Saccate town portal to talk to Dewey, and inspects automap, journal, and character sheet', async ({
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

    // Wait for Book I 3D world to load at (57, 51) outside Saccate Gate facing South
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'world', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book1');

    // Enable Instant Step for deterministic E2E movement
    await page.getByTestId('hud-settings-btn').click();
    await page.getByTestId('setting-classic-step').check();
    await page.getByTestId('settings-dialog-close').click();

    // 2. Step 1 tile South to (57, 52) facing the overworld monster at (57, 53) and engage spatially
    await page.keyboard.press('KeyW');
    await page.getByTestId('hud-interact-btn').click();
    await expect(page.getByTestId('combat-overlay')).toBeVisible();
    await page.getByTestId('combat-speed-instant').click();

    for (let round = 0; round < 8; round += 1) {
      const status = await page.getByTestId('combat-overlay').getAttribute('data-combat-status');
      if (status !== 'active') break;
      await page.getByTestId('combat-repeat-btn').click();
    }

    const finalStatus = await page
      .getByTestId('combat-overlay')
      .getAttribute('data-combat-status');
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

    // 3. Turn 180 degrees North, walk through Saccate Town portal (57, 50) -> book1:town (26, 58),
    // and step forward onto Dewey at (26, 57) to converse spatially
    await page.keyboard.press('KeyE');
    await page.keyboard.press('KeyE');
    await page.keyboard.press('KeyW'); // (57, 51)
    await page.keyboard.press('KeyW'); // (57, 50) -> portal into book1:town (26, 58)
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-map-id', 'book1:town', {
      timeout: 10_000,
    });
    await page.keyboard.press('KeyW'); // (26, 57) -> Dewey!

    await expect(page.getByTestId('dialogue-panel')).toBeVisible();
    await page.getByTestId('dialogue-topic-governor').click();
    await expect(page.getByTestId('dialogue-transcript')).toContainText('Governor of Saccate');

    // Type free-text keyword NUORE to auto-log a clue into Journal
    await page.getByTestId('dialogue-input').fill('nuore');
    await page.getByTestId('dialogue-ask-btn').click();
    await expect(page.getByTestId('dialogue-transcript')).toContainText('Processed Nuore');
    await page.getByTestId('dialogue-topic-bye').click();
    await expect(page.getByTestId('dialogue-panel')).toBeHidden();

    // 4. Verify auto-logged quest & clue in Quest Journal (via DOS System Menu or J)
    await page.getByTestId('hud-saves-btn').click();
    await page.getByTestId('system-journal-btn').click();
    await expect(page.getByTestId('journal-panel')).toBeVisible();
    await expect(page.getByTestId('quest-milestone-saccate_briefing')).toHaveClass(/is-done/);
    await expect(page.getByTestId('journal-entries-list')).toContainText('Nuore');
    await page.keyboard.press('Escape');

    // 5. Verify Automap (clicking embedded stone-automap-well) & persistent custom pin
    await page.locator('.stone-automap-well').click();
    await expect(page.getByTestId('automap-panel')).toBeVisible();
    await page.getByTestId('automap-pin-input').fill('Saccate Gate');
    await page.getByTestId('automap-add-pin-btn').click();
    await expect(page.getByTestId('automap-pin-list')).toContainText('Saccate Gate');
    await page.keyboard.press('Escape');

    // 6. Verify Carved-Stone 10-Slot Character Sheet (clicking active hero portrait)
    await page.getByTestId('hud-hero-0').click();
    await expect(page.getByTestId('overlay-inventory')).toBeVisible();
    await expect(page.getByTestId('party-paperdoll')).toBeVisible();
    await page.keyboard.press('Escape');

    expect(errors).toEqual([]);
  });
});
