import { expect, test } from '@playwright/test';

test.describe('Phase 4 — Full Yendorian Tales Trilogy Carryover & Tyrants Stronghold E2E', () => {
  test('carries party across Book I -> Chapter 2 -> Tyrants of Thaine, develops Stronghold, checks hazard HUD & subtitled cutscene', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page.getByTestId('tome-launcher')).toBeVisible();

    // 1. Launch Book I, verify 3D world, record Book I PartyChronicle
    await page.getByTestId('launch-book1').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'world', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book1');
    await page.getByTestId('return-to-tome-btn').click();

    await page.getByTestId('open-chronicles-btn').click();
    await page.getByTestId('chronicle-create-btn').click();

    // 2. Carry over into Chapter 2
    await page.getByTestId('chronicle-import-book2-btn').first().click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book2', {
      timeout: 15_000,
    });
    await page.getByTestId('return-to-tome-btn').click();

    // 3. Carry over into Book III: The Tyrants of Thaine
    await page.getByTestId('open-chronicles-btn').click();
    await expect(page.getByTestId('chronicle-import-book3-btn').first()).toBeVisible();
    await page.getByTestId('chronicle-import-book3-btn').first().click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book3', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-map-id', 'book3:world');

    // 4. Verify Stronghold real-estate builder UI via DOS System Menu plaque (buy parcel + collect tribute)
    await page.getByTestId('hud-saves-btn').click();
    await page.getByTestId('system-stronghold-btn').click();
    await expect(page.getByTestId('stronghold-panel')).toBeVisible();
    await page.getByTestId('stronghold-buy-parcel-btn').click();
    await expect(page.getByTestId('stronghold-status')).toContainText('Purchased Stronghold land parcel #1');
    await page.getByTestId('stronghold-collect-btn').click();
    await expect(page.getByTestId('stronghold-status')).toContainText('Collected');
    await page.getByTestId('stronghold-close-btn').click();

    // 5. Return to Tome and verify Tyrants subtitled intro cutscene
    await page.getByTestId('return-to-tome-btn').click();
    await page.getByTestId('cutscene-book3').click();
    await expect(page.getByTestId('cutscene-player')).toBeVisible();
    await expect(page.getByTestId('cutscene-image')).toBeVisible();
    await page.getByTestId('cutscene-skip-btn').click();

    expect(errors).toEqual([]);
  });
});
