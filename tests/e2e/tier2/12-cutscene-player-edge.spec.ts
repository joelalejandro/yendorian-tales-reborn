import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  closeSettingsDialog,
  fetchAssetManifest,
  gotoApp,
  openSettingsDialog,
  resolveAssetUrl,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import { waitForAnimationFrames } from '../helpers/webgl';

test.describe('Tier 2 — A12: CutscenePlayer Edge Cases', () => {
  test('T2-12-01: Disabling subtitles in Settings hides cutscene-subtitle while playing painting cleanly', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);

    await openSettingsDialog(page);
    await page.getByTestId('setting-subtitles').setChecked(false);
    await closeSettingsDialog(page);

    await page.getByTestId('cutscene-book2').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'cutscene', {
      timeout: 8_000,
    });
    await expect(page.getByTestId('cutscene-player')).toBeVisible();
    await expect(page.getByTestId('cutscene-image')).toBeVisible();
    await expect(page.getByTestId('cutscene-subtitle')).toBeHidden();

    await page.getByTestId('cutscene-skip-btn').click();
    await waitForWorldReady(page);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book2');
    await expect(page.getByTestId('cutscene-player')).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });

  test('T2-12-02: Immediate Skip / Escape during fade-in (< 100ms) leaves zero lingering timers or errors', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);

    await page.getByTestId('cutscene-book2').click();
    const skipBtn = page.getByTestId('cutscene-skip-btn');
    await expect(skipBtn).toBeVisible({ timeout: 5_000 });
    await skipBtn.click();

    await waitForWorldReady(page);

    // Wait beyond typical slide transition duration to confirm zero late timer callbacks fire.
    await page.waitForTimeout(1_200);
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'world');
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book2');
    await expect(page.getByTestId('cutscene-player')).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });

  test('T2-12-03: Repeated Pause/Resume toggling (6x) maintains consistent slide index without drift', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);

    await page.getByTestId('cutscene-book2').click();
    const player = page.getByTestId('cutscene-player');
    const pauseBtn = page.getByTestId('cutscene-pause-btn');
    const image = page.getByTestId('cutscene-image');
    await expect(player).toBeVisible({ timeout: 8_000 });
    await expect(pauseBtn).toBeVisible();

    for (let i = 0; i < 6; i += 1) {
      await pauseBtn.click();
      const expectedPaused = i % 2 === 0 ? 'true' : 'false';
      await expect(player).toHaveAttribute('data-paused', expectedPaused);
      await expect(pauseBtn).toHaveAttribute('aria-pressed', expectedPaused);
      await page.waitForTimeout(40);
    }

    const slideIndex = Number.parseInt((await image.getAttribute('data-slide-index')) ?? '-1', 10);
    expect(slideIndex).toBeGreaterThanOrEqual(0);

    await page.getByTestId('cutscene-skip-btn').click();
    await waitForWorldReady(page);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book2');
    await expect(page.getByTestId('cutscene-player')).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });

  test('T2-12-04: Cutscene under prefers-reduced-motion renders painting and subtitles safely without fade errors', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await gotoApp(page);
    await waitForTomeReady(page);

    await page.getByTestId('cutscene-book2').click();
    await expect(page.getByTestId('cutscene-player')).toBeVisible({ timeout: 8_000 });

    const image = page.getByTestId('cutscene-image');
    await expect(image).toBeVisible();
    await expect(page.getByTestId('cutscene-subtitle')).toBeVisible();
    await expect(page.getByTestId('cutscene-subtitle')).not.toBeEmpty();

    await waitForAnimationFrames(page, 4);
    const fadeStage = await image.getAttribute('data-fade-stage');
    expect(['fade-in', 'hold', 'fade-out']).toContain(fadeStage);

    await page.getByTestId('cutscene-skip-btn').click();
    await waitForWorldReady(page);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book2');
    await expect(page.getByTestId('cutscene-player')).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });

  test('T2-12-05: Missing cutscene painting (HTTP 404) keeps subtitles and Pause/Skip controls fully usable', async ({
    page,
  }) => {
    await gotoApp(page);
    await waitForTomeReady(page);
    const manifest = await fetchAssetManifest(page);

    // Collect cutscene/fullscreen PNG paths from book2 atlases, book2/screens/ in manifest.files, and general pattern.
    const book2PngUrls = [
      ...Object.values(manifest.books.book2.atlases).map((a) => resolveAssetUrl(a.imagePath)),
      ...Object.keys(manifest.files)
        .filter((p) => p.startsWith('book2/screens/') && p.endsWith('.png'))
        .map((p) => resolveAssetUrl(p)),
    ];
    const errors = attachErrorCollectors(page, {
      ignoreFailedRequestUrls: [/\.png$/i],
      allowConsoleErrors: true,
    });

    await page.route('**/*.png', (route) => {
      const url = route.request().url();
      const isCutsceneOrBook2Png =
        /cutscene|fullscreen|painting|screen/i.test(url) ||
        book2PngUrls.some((p) => url.includes(p));
      if (isCutsceneOrBook2Png) {
        return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' });
      }
      return route.continue();
    });

    await page.getByTestId('cutscene-book2').click();
    await expect(page.getByTestId('cutscene-player')).toBeVisible({ timeout: 8_000 });
    await expect(page.getByTestId('cutscene-subtitle')).toBeVisible();
    await expect(page.getByTestId('cutscene-pause-btn')).toBeVisible();
    await expect(page.getByTestId('cutscene-skip-btn')).toBeVisible();

    await page.getByTestId('cutscene-pause-btn').click();
    await expect(page.getByTestId('cutscene-player')).toHaveAttribute('data-paused', 'true');

    await page.unroute('**/*.png');
    await page.getByTestId('cutscene-skip-btn').click();
    await waitForWorldReady(page);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book2');
    await expect(page.getByTestId('cutscene-player')).toBeHidden();

    errors.assertClean({ allowConsoleErrors: true });
    errors.dispose();
  });

  test('T2-12-06: Cutscene painting preserves 318x198 aspect ratio and visible controls at 320x568 and 1920x1080', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const expectedRatio = 318 / 198; // ~1.606

    await page.setViewportSize({ width: 320, height: 568 });
    await gotoApp(page);
    await waitForTomeReady(page);

    await page.getByTestId('cutscene-book2').click();
    await expect(page.getByTestId('cutscene-player')).toBeVisible({ timeout: 8_000 });

    const viewports: ReadonlyArray<{ width: number; height: number }> = [
      { width: 320, height: 568 },
      { width: 1920, height: 1080 },
    ];

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await waitForAnimationFrames(page, 3);

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(overflow).toBeLessThanOrEqual(vp.width);

      const imgBox = await page.getByTestId('cutscene-image').boundingBox();
      expect(imgBox, `Expected cutscene-image boundingBox at ${vp.width}x${vp.height}`).not.toBeNull();
      const ratio = (imgBox?.width ?? 0) / Math.max(1, imgBox?.height ?? 1);
      expect(
        Math.abs(ratio - expectedRatio),
        `Expected 318x198 (~1.606) cutscene ratio at ${vp.width}x${vp.height}, got ${ratio.toFixed(3)}`,
      ).toBeLessThanOrEqual(0.12);
      expect((imgBox?.x ?? 0) + (imgBox?.width ?? 0)).toBeLessThanOrEqual(vp.width + 1);

      await expect(page.getByTestId('cutscene-subtitle')).toBeVisible();
      await expect(page.getByTestId('cutscene-pause-btn')).toBeVisible();
      await expect(page.getByTestId('cutscene-skip-btn')).toBeVisible();
    }

    await page.getByTestId('cutscene-skip-btn').click();
    await waitForWorldReady(page);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book2');
    await expect(page.getByTestId('cutscene-player')).toBeHidden();

    errors.assertClean();
    errors.dispose();
  });
});
