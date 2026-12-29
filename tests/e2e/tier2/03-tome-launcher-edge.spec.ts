import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  gotoApp,
  launchBookFromTome,
  openSettingsDialog,
  returnToTomeLauncher,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import { clearBrowserStorage } from '../helpers/storage';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 2 — A03: TomeLauncher & Settings Edge Cases', () => {
  test('T2-03-01: Rapid double-click on Book I launch transitions cleanly once with a single WebGL2 canvas', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);

    const launchBtn = page.getByTestId('launch-book1');
    await expect(launchBtn).toBeVisible();
    await launchBtn.dblclick();

    await waitForWorldReady(page);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book1');
    await expect(page.locator('#game-canvas')).toHaveCount(1);

    const png = await captureCanvasPng(page);
    assertCanvasNonBlank(png, { minUniqueColors: 10 });

    errors.assertClean();
    errors.dispose();
  });

  test('T2-03-02: Nested Escape closes Settings dialog only and second Escape on TomeLauncher is a safe no-op', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);

    await openSettingsDialog(page);
    const settingsDialog = page.getByTestId('settings-dialog');
    await expect(settingsDialog).toBeVisible();
    await expect(settingsDialog).toHaveAttribute('open', '');

    // First Escape closes only the Settings <dialog>.
    await page.keyboard.press('Escape');
    await expect(settingsDialog).toBeHidden({ timeout: 5_000 });
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'tome');
    await expect(page.getByTestId('tome-launcher')).toBeVisible();

    // Second Escape on TomeLauncher is a safe no-op.
    await page.keyboard.press('Escape');
    await waitForAnimationFrames(page, 2);
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'tome');
    await expect(page.getByTestId('tome-launcher')).toBeVisible();

    errors.assertClean();
    errors.dispose();
  });

  test('T2-03-03: Keyboard-only Tab navigation reaches all 3 books & utility buttons and Enter launches Book I', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);

    const visitedTestIds = new Set<string>();
    const requiredTargets = [
      'launch-book1',
      'launch-book2',
      'launch-book3',
      'open-saves-btn',
      'open-chronicles-btn',
      'open-settings-btn',
    ] as const;

    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press('Tab');
      const focusedTestId = await page.evaluate(() => {
        const active = document.activeElement;
        return active instanceof HTMLElement ? active.getAttribute('data-testid') : null;
      });
      if (focusedTestId) {
        visitedTestIds.add(focusedTestId);
      }
      if (requiredTargets.every((id) => visitedTestIds.has(id))) {
        break;
      }
    }

    for (const id of requiredTargets) {
      expect(
        visitedTestIds.has(id),
        `Expected Tab order on TomeLauncher to reach [data-testid="${id}"], visited: ${Array.from(visitedTestIds).join(', ')}`,
      ).toBe(true);
    }

    // Focus Book I launch button via keyboard and press Enter to launch.
    await page.getByTestId('launch-book1').focus();
    await page.keyboard.press('Enter');
    await waitForWorldReady(page);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book1');

    errors.assertClean();
    errors.dispose();
  });

  test('T2-03-04: Fresh profile Chronicles dialog shows clean empty state with no undefined/NaN artifacts', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);

    await page.getByTestId('open-chronicles-btn').click();
    const dialog = page.getByTestId('chronicles-dialog');
    await expect(dialog).toBeVisible();

    const emptyState = page.getByTestId('chronicle-empty-state');
    await expect(emptyState).toBeVisible();
    const emptyText = ((await emptyState.textContent()) ?? '').trim();
    expect(emptyText.length).toBeGreaterThan(0);
    expect(emptyText).not.toMatch(/\bundefined\b|\bNaN\b/i);

    await expect(page.getByTestId('chronicle-item')).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });

  test('T2-03-05: Settings dialog under 320x568 mobile viewport fits horizontally and keeps Close reachable', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await gotoApp(page);
    await waitForTomeReady(page);

    await openSettingsDialog(page);
    const dialog = page.getByTestId('settings-dialog');
    await expect(dialog).toBeVisible();

    const box = await dialog.boundingBox();
    expect(box, 'Expected visible boundingBox for settings-dialog at 320x568').not.toBeNull();
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(321);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(overflow).toBeLessThanOrEqual(320);

    const closeBtn = page.getByTestId('settings-dialog-close');
    await closeBtn.scrollIntoViewIfNeeded();
    await expect(closeBtn).toBeVisible();
    await closeBtn.click();
    await expect(dialog).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });

  test('T2-03-06: Rapid sequential book switching (book1 -> Tome -> book2 -> Tome -> book3) disposes cleanly', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);

    await launchBookFromTome(page, 'book1');
    const png1 = await captureCanvasPng(page);
    assertCanvasNonBlank(png1, { minUniqueColors: 10 });

    await returnToTomeLauncher(page);
    await launchBookFromTome(page, 'book2');
    const png2 = await captureCanvasPng(page);
    assertCanvasNonBlank(png2, { minUniqueColors: 10 });

    await returnToTomeLauncher(page);
    await launchBookFromTome(page, 'book3');
    const png3 = await captureCanvasPng(page);
    assertCanvasNonBlank(png3, { minUniqueColors: 10 });

    // Confirm distinct rendered worlds across books.
    assertCanvasChanged(png1, png2, { minDiffRatio: 0.03 });
    assertCanvasChanged(png2, png3, { minDiffRatio: 0.03 });

    await returnToTomeLauncher(page);
    await expect(page.getByTestId('tome-launcher')).toBeVisible();

    errors.assertClean();
    errors.dispose();
  });
});
