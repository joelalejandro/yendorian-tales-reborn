import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  closeSettingsDialog,
  gotoApp,
  launchBookFromTome,
  openSettingsDialog,
  readHudPose,
  readViewportTelemetry,
  returnToTomeLauncher,
  waitForTomeReady,
} from '../helpers/app';
import { clearBrowserStorage } from '../helpers/storage';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 1 — Area A03: Tome of Yendor 3-Book Launcher & Settings', () => {
  test.beforeEach(async ({ page }) => {
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
  });

  test('T1-03-01: Tome of Yendor hub displays all 3 books & primary navigation actions', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'tome');
    await expect(page.getByTestId('tome-launcher')).toBeVisible();
    await expect(page.locator('#tome-title')).toHaveText(/Yendorian Tales Reborn/i);

    for (const bookId of ['book1', 'book2', 'book3'] as const) {
      const card = page.getByTestId(`book-card-${bookId}`);
      await expect(card).toBeVisible();
      await expect(card).toHaveAttribute('data-book', bookId);
      await expect(page.getByTestId(`launch-${bookId}`)).toBeEnabled();
      await expect(page.getByTestId(`cutscene-${bookId}`)).toBeEnabled();
    }

    await expect(page.getByTestId('open-saves-btn')).toBeVisible();
    await expect(page.getByTestId('open-chronicles-btn')).toBeVisible();
    await expect(page.getByTestId('open-settings-btn')).toBeVisible();
    await expect(page.getByTestId('tome-continue')).toBeDisabled();

    errors.assertClean();
    errors.dispose();
  });

  test('T1-03-02: Launch Book I into live 3D WebGL2 world', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    await launchBookFromTome(page, 'book1');
    const telemetry = await readViewportTelemetry(page);
    const pose = await readHudPose(page);

    expect(telemetry.screen).toBe('world');
    expect(telemetry.book).toBe('book1');
    expect(pose.areaName.length).toBeGreaterThan(0);

    await waitForAnimationFrames(page, 3);
    const canvasPng = await captureCanvasPng(page);
    assertCanvasNonBlank(canvasPng, { minNonBgRatio: 0.15, minUniqueColors: 12 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-03-03: Launch Chapter 2 & Tyrants of Thaine into live 3D world with distinct visuals', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await launchBookFromTome(page, 'book2');
    const b2Telemetry = await readViewportTelemetry(page);
    expect(b2Telemetry.book).toBe('book2');
    const b2Png = await captureCanvasPng(page);
    assertCanvasNonBlank(b2Png, { minNonBgRatio: 0.1, minUniqueColors: 8 });

    await returnToTomeLauncher(page);

    await launchBookFromTome(page, 'book3');
    const b3Telemetry = await readViewportTelemetry(page);
    expect(b3Telemetry.book).toBe('book3');
    const b3Png = await captureCanvasPng(page);
    assertCanvasNonBlank(b3Png, { minNonBgRatio: 0.1, minUniqueColors: 8 });

    assertCanvasChanged(b2Png, b3Png, { minDiffRatio: 0.05 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-03-04: Open & close accessible Settings <dialog>', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    const openBtn = page.getByTestId('open-settings-btn');
    await openBtn.click();

    const dialog = page.getByTestId('settings-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('open', '');

    await expect(page.getByTestId('setting-viewport-mode')).toBeVisible();
    await expect(page.getByTestId('setting-hud-mode')).toBeVisible();
    await expect(page.getByTestId('setting-classic-step')).toBeVisible();
    await expect(page.getByTestId('setting-crt')).toBeVisible();
    await expect(page.getByTestId('setting-reverb')).toBeVisible();
    await expect(page.getByTestId('setting-subtitles')).toBeVisible();
    await expect(page.getByTestId('setting-music-volume')).toBeVisible();
    await expect(page.getByTestId('setting-sfx-volume')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Reopen and verify explicit Close button dismisses it too
    await openBtn.click();
    await expect(dialog).toBeVisible();
    await page.getByTestId('settings-dialog-close').click();
    await expect(dialog).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });

  test('T1-03-05: Settings persist across browser reload', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    await openSettingsDialog(page);
    await page.getByTestId('setting-viewport-mode').selectOption('classic43');
    await page.getByTestId('setting-classic-step').setChecked(true);
    await page.getByTestId('setting-crt').setChecked(true);
    await page.getByTestId('setting-music-volume').fill('0.4');
    await page.getByTestId('setting-music-volume').dispatchEvent('input');
    await page.getByTestId('setting-music-volume').dispatchEvent('change');
    await closeSettingsDialog(page);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);

    await openSettingsDialog(page);
    await expect(page.getByTestId('setting-viewport-mode')).toHaveValue('classic43');
    await expect(page.getByTestId('setting-classic-step')).toBeChecked();
    await expect(page.getByTestId('setting-crt')).toBeChecked();
    const volumeVal = Number.parseFloat(
      await page.getByTestId('setting-music-volume').inputValue(),
    );
    expect(Math.abs(volumeVal - 0.4)).toBeLessThanOrEqual(0.05);
    await closeSettingsDialog(page);

    await launchBookFromTome(page, 'book1');
    const telemetry = await readViewportTelemetry(page);
    expect(telemetry.viewportMode).toBe('classic43');
    expect(telemetry.classicStep).toBe(true);
    expect(telemetry.crt).toBe(true);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-03-06: Saves & Chronicles modal access from TomeLauncher', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    await page.getByTestId('open-saves-btn').click();
    const saveDialog = page.getByTestId('save-dialog');
    await expect(saveDialog).toBeVisible();
    await expect(saveDialog).toHaveAttribute('open', '');
    await expect(page.getByTestId('save-slot-list')).toBeVisible();
    await expect(page.getByTestId('save-empty-state')).toBeVisible();
    await expect(page.getByTestId('save-import-btn')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(saveDialog).toBeHidden();

    await page.getByTestId('open-chronicles-btn').click();
    const chroniclesDialog = page.getByTestId('chronicles-dialog');
    await expect(chroniclesDialog).toBeVisible();
    await expect(chroniclesDialog).toHaveAttribute('open', '');
    await expect(page.getByTestId('chronicle-list')).toBeVisible();
    await expect(page.getByTestId('chronicle-empty-state')).toBeVisible();
    await expect(page.getByTestId('chronicle-import-btn')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(chroniclesDialog).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });

  test('T1-03-07: Return to TomeLauncher from active 3D world', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    await launchBookFromTome(page, 'book1');
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'world');

    await page.getByTestId('return-to-tome-btn').click();
    await waitForTomeReady(page);

    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'tome');
    await expect(page.getByTestId('launch-book1')).toBeEnabled();
    await expect(page.getByTestId('launch-book2')).toBeEnabled();
    await expect(page.getByTestId('launch-book3')).toBeEnabled();

    errors.assertClean();
    errors.dispose();
  });
});
