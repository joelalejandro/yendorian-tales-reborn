import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  closeSettingsDialog,
  gotoApp,
  launchBookFromTome,
  openSettingsDialog,
  readViewportTelemetry,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import { clearBrowserStorage } from '../helpers/storage';
import {
  assertCanvasNonBlank,
  captureCanvasPng,
  installWebGL2UnavailableMock,
  probeWebGL2Context,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 2 — A01: Boot & WebGL2 Edge Cases', () => {
  test('T2-01-01: WebGL2 unavailable renders accessible role="alert" fallback without uncaught pageerror', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page, { allowConsoleErrors: true });
    await installWebGL2UnavailableMock(page);

    await gotoApp(page);

    const fallback = page.getByTestId('webgl-fallback');
    await expect(fallback).toBeVisible({ timeout: 10_000 });
    await expect(fallback).toHaveAttribute('role', 'alert');
    await expect(fallback).toContainText(/WebGL2/i);

    const canvas = page.locator('#game-canvas');
    if ((await canvas.count()) > 0) {
      await expect(canvas).toHaveAttribute('data-webgl-ready', 'false');
    }

    const probe = await probeWebGL2Context(page);
    expect(probe.available).toBe(false);

    // Zero uncaught exceptions or failed static asset requests even when WebGL2 is absent.
    errors.assertClean({ allowConsoleErrors: true });
    errors.dispose();
  });

  test('T2-01-02: Narrow mobile viewport (320x568) renders TomeLauncher and World HUD with zero horizontal overflow', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.setViewportSize({ width: 320, height: 568 });

    await gotoApp(page);
    await waitForTomeReady(page);

    const tomeOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(
      tomeOverflow.scrollWidth,
      `Expected no horizontal overflow at 320x568 on TomeLauncher (scrollWidth=${tomeOverflow.scrollWidth})`,
    ).toBeLessThanOrEqual(320);

    for (const testId of ['launch-book1', 'open-saves-btn', 'open-settings-btn'] as const) {
      const btn = page.getByTestId(testId);
      await btn.scrollIntoViewIfNeeded();
      await expect(btn).toBeVisible();
      const box = await btn.boundingBox();
      expect(box, `Expected visible bounding box for ${testId}`).not.toBeNull();
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(321);
    }

    await launchBookFromTome(page, 'book1');

    const worldOverflow = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(
      worldOverflow,
      `Expected no horizontal overflow at 320x568 in World HUD (scrollWidth=${worldOverflow})`,
    ).toBeLessThanOrEqual(320);

    const png = await captureCanvasPng(page);
    assertCanvasNonBlank(png, { minUniqueColors: 8, minNonBgRatio: 0.05 });

    errors.assertClean();
    errors.dispose();
  });

  test('T2-01-03: SVGA (800x600) and Full HD (1920x1080) viewport extremes scale canvas cleanly without clipping', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    // SVGA 800x600
    await page.setViewportSize({ width: 800, height: 600 });
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
    await waitForAnimationFrames(page, 3);

    const boxSvga = await page.locator('#game-canvas').boundingBox();
    expect(boxSvga).not.toBeNull();
    expect(boxSvga?.width ?? 0).toBeGreaterThanOrEqual(760);
    expect(boxSvga?.width ?? 0).toBeLessThanOrEqual(801);
    expect(boxSvga?.height ?? 0).toBeGreaterThanOrEqual(560);
    expect(boxSvga?.height ?? 0).toBeLessThanOrEqual(601);
    assertCanvasNonBlank(await captureCanvasPng(page), { minUniqueColors: 10 });

    // Full HD 1920x1080
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
    await waitForAnimationFrames(page, 3);

    const boxFhd = await page.locator('#game-canvas').boundingBox();
    expect(boxFhd).not.toBeNull();
    expect(boxFhd?.width ?? 0).toBeGreaterThanOrEqual(1880);
    expect(boxFhd?.width ?? 0).toBeLessThanOrEqual(1921);
    expect(boxFhd?.height ?? 0).toBeGreaterThanOrEqual(1040);
    expect(boxFhd?.height ?? 0).toBeLessThanOrEqual(1081);
    assertCanvasNonBlank(await captureCanvasPng(page), { minUniqueColors: 10 });

    errors.assertClean();
    errors.dispose();
  });

  test('T2-01-04: Dynamic multi-step resize (1280x720 -> 320x568 -> 1920x1080 -> 800x600) preserves WebGL2 context', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const sequence: ReadonlyArray<{ width: number; height: number }> = [
      { width: 320, height: 568 },
      { width: 1920, height: 1080 },
      { width: 800, height: 600 },
    ];

    for (const vp of sequence) {
      await page.setViewportSize(vp);
      await waitForAnimationFrames(page, 4);

      await expect(page.locator('#game-canvas')).toHaveAttribute('data-webgl-ready', 'true');
      const box = await page.locator('#game-canvas').boundingBox();
      expect(box, `Expected canvas boundingBox at ${vp.width}x${vp.height}`).not.toBeNull();
      expect(box?.width ?? 0).toBeGreaterThan(vp.width * 0.8);
      expect(box?.width ?? 0).toBeLessThanOrEqual(vp.width + 1);
      expect(box?.height ?? 0).toBeGreaterThan(vp.height * 0.8);
      expect(box?.height ?? 0).toBeLessThanOrEqual(vp.height + 1);

      const png = await captureCanvasPng(page);
      assertCanvasNonBlank(png, { minUniqueColors: 8, minNonBgRatio: 0.05 });
    }

    errors.assertClean();
    errors.dispose();
  });

  test('T2-01-05: prefers-reduced-motion: reduce boots cleanly, suppresses head-bob, and renders WebGL2', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });

    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const telemetry = await readViewportTelemetry(page);
    expect(telemetry.headBob).toBe(false);

    const png = await captureCanvasPng(page);
    assertCanvasNonBlank(png, { minUniqueColors: 10 });

    errors.assertClean();
    errors.dispose();
  });

  test('T2-01-06: Corrupted localStorage settings JSON recovers cleanly to DEFAULT_SETTINGS', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);

    // Mutate a setting once so the app writes its real persistence key to localStorage.
    await openSettingsDialog(page);
    await page.getByTestId('setting-crt').setChecked(true);
    await closeSettingsDialog(page);

    // Corrupt every persisted localStorage entry (and seed common fallback key if none written).
    await page.evaluate(() => {
      const keys = Object.keys(window.localStorage);
      if (keys.length === 0) {
        window.localStorage.setItem('yendorian-tales-settings', '{corrupt');
      } else {
        for (const key of keys) {
          window.localStorage.setItem(key, '{corrupt');
        }
      }
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);

    // Settings dialog must recover cleanly to canonical DEFAULT_SETTINGS.
    await openSettingsDialog(page);
    await expect(page.getByTestId('setting-viewport-mode')).toHaveValue('widescreen');
    await expect(page.getByTestId('setting-hud-mode')).toHaveValue('modern');
    await expect(page.getByTestId('setting-crt')).not.toBeChecked();
    await expect(page.getByTestId('setting-classic-step')).not.toBeChecked();
    await expect(page.getByTestId('setting-mute')).not.toBeChecked();
    await expect(page.getByTestId('setting-subtitles')).toBeChecked();
    await closeSettingsDialog(page);

    await launchBookFromTome(page, 'book1');
    await waitForWorldReady(page);
    const telemetry = await readViewportTelemetry(page);
    expect(telemetry.viewportMode).toBe('widescreen');
    expect(telemetry.crt).toBe(false);
    expect(telemetry.classicStep).toBe(false);

    errors.assertClean();
    errors.dispose();
  });
});
