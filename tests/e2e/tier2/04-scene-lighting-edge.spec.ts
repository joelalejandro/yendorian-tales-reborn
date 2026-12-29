import { expect, test } from '@playwright/test';
import type { LightingProfile } from '../../../src/engine/types';
import {
  assertViewportAspectRatio,
  attachErrorCollectors,
  closeDevInspector,
  findCellNeighborInAssetMap,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  setInspectorLighting,
  setInspectorToggle,
  setViewportModeUI,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  CENTER_VIEWPORT_CROP,
  computeImageDiffRatio,
  measureCanvasLuminance,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 2 — A04: SceneManager & Lighting Edge Cases', () => {
  test('T2-04-01: classic43 viewport at narrow portrait (320x568) preserves 4:3 ratio without horizontal overflow', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await setViewportModeUI(page, 'classic43');
    await waitForAnimationFrames(page, 3);

    const dims = await assertViewportAspectRatio(page, 'classic43', 0.06);
    expect(dims.width).toBeLessThanOrEqual(320);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(overflow).toBeLessThanOrEqual(320);

    assertCanvasNonBlank(await captureCanvasPng(page), { minUniqueColors: 8 });
    errors.assertClean();
    errors.dispose();
  });

  test('T2-04-02: classic43 viewport at Full HD (1920x1080) pillarboxes centrally at 4:3 aspect ratio', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await setViewportModeUI(page, 'classic43');
    await waitForAnimationFrames(page, 3);

    const dims = await assertViewportAspectRatio(page, 'classic43', 0.06);
    expect(dims.width).toBeLessThan(1920);

    const box = await page.locator('#game-canvas').boundingBox();
    expect(box).not.toBeNull();
    const leftMargin = box?.x ?? 0;
    const rightMargin = 1920 - ((box?.x ?? 0) + (box?.width ?? 0));
    expect(Math.abs(leftMargin - rightMargin)).toBeLessThanOrEqual(40);

    assertCanvasNonBlank(await captureCanvasPng(page), { minUniqueColors: 10 });
    errors.assertClean();
    errors.dispose();
  });

  test('T2-04-03: Rapid widescreen <-> classic43 toggles interleaved with resizes leave final aspect ratio exact', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const steps: ReadonlyArray<{ mode: 'widescreen' | 'classic43'; width: number; height: number }> =
      [
        { mode: 'classic43', width: 1280, height: 720 },
        { mode: 'widescreen', width: 800, height: 600 },
        { mode: 'classic43', width: 800, height: 600 },
        { mode: 'widescreen', width: 1280, height: 720 },
        { mode: 'classic43', width: 1280, height: 720 },
      ];

    for (const step of steps) {
      await page.setViewportSize({ width: step.width, height: step.height });
      await setViewportModeUI(page, step.mode);
      await waitForAnimationFrames(page, 2);
    }

    await expect(page.getByTestId('world-viewport')).toHaveAttribute(
      'data-viewport-mode',
      'classic43',
    );
    await assertViewportAspectRatio(page, 'classic43', 0.06);
    assertCanvasNonBlank(await captureCanvasPng(page), { minUniqueColors: 10 });

    errors.assertClean();
    errors.dispose();
  });

  test('T2-04-04: Torch OFF drops luminance markedly in dark mine while leaving outdoor daylight stable', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Measure outdoor daylight with torch ON vs OFF.
    await setInspectorLighting(page, 'outdoor');
    await setInspectorToggle(page, 'torch', true);
    await waitForAnimationFrames(page, 3);
    const outdoorOn = measureCanvasLuminance(await captureCanvasPng(page), {
      region: CENTER_VIEWPORT_CROP,
    });

    await setInspectorToggle(page, 'torch', false);
    await waitForAnimationFrames(page, 3);
    const outdoorOff = measureCanvasLuminance(await captureCanvasPng(page), {
      region: CENTER_VIEWPORT_CROP,
    });

    // Switch to Book I mine (facing a real wall) and compare torch ON vs OFF.
    const mineSpot = await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'wall');
    expect(mineSpot, 'Expected a passable cell facing a mine wall').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: mineSpot?.standX ?? 16,
      y: mineSpot?.standY ?? 16,
      facing: mineSpot?.facing ?? 0,
    });
    await setInspectorLighting(page, 'mine');
    await setInspectorToggle(page, 'torch', true);
    await waitForAnimationFrames(page, 3);
    const mineOn = measureCanvasLuminance(await captureCanvasPng(page), {
      region: CENTER_VIEWPORT_CROP,
    });

    await setInspectorToggle(page, 'torch', false);
    await waitForAnimationFrames(page, 3);
    const mineOff = measureCanvasLuminance(await captureCanvasPng(page), {
      region: CENTER_VIEWPORT_CROP,
    });

    const mineDrop = mineOn.mean - mineOff.mean;
    const outdoorDelta = Math.abs(outdoorOn.mean - outdoorOff.mean);

    expect(
      mineDrop,
      `Expected torch ON to brighten dark mine (on=${mineOn.mean.toFixed(2)}, off=${mineOff.mean.toFixed(2)})`,
    ).toBeGreaterThan(2.0);
    expect(
      mineDrop,
      `Expected mine torch luminance impact (${mineDrop.toFixed(2)}) to exceed outdoor daylight delta (${outdoorDelta.toFixed(2)})`,
    ).toBeGreaterThan(outdoorDelta);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-04-05: Five simultaneous overlapping dynamic spell lights render and expire cleanly', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const mineSpot = await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'wall');
    expect(mineSpot, 'Expected a passable cell facing a mine wall for spell lights').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: mineSpot?.standX ?? 16,
      y: mineSpot?.standY ?? 16,
      facing: mineSpot?.facing ?? 0,
    });
    await setInspectorLighting(page, 'mine');
    await setInspectorToggle(page, 'torch', false);
    await waitForAnimationFrames(page, 2);

    const baselinePng = await captureCanvasPng(page);

    await openDevInspector(page);
    const spellBtn = page.getByTestId('inspector-spell-light-btn');
    await expect(spellBtn).toBeVisible();
    for (let i = 0; i < 5; i += 1) {
      await spellBtn.click();
    }
    await closeDevInspector(page);
    await waitForAnimationFrames(page, 2);

    const litPng = await captureCanvasPng(page);
    assertCanvasNonBlank(litPng, { minUniqueColors: 4, minNonBgRatio: 0.02 });
    assertCanvasChanged(baselinePng, litPng, { minDiffRatio: 0.01 });

    // Wait for transient spell lights to expire and verify scene recovers cleanly.
    await page.waitForTimeout(1_400);
    await waitForAnimationFrames(page, 3);
    const settledPng = await captureCanvasPng(page);
    const residualDiff = computeImageDiffRatio(baselinePng, settledPng, {
      region: CENTER_VIEWPORT_CROP,
    });
    expect(residualDiff).toBeLessThan(0.15);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-04-06: Rapid lighting profile cycle (outdoor -> town -> mine -> dungeon -> outdoor) updates fog/sky cleanly', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await setInspectorLighting(page, 'outdoor');
    await waitForAnimationFrames(page, 3);
    const outdoorStartPng = await captureCanvasPng(page);

    const cycle: readonly LightingProfile[] = ['town', 'mine', 'dungeon', 'outdoor'];
    let minePng: Buffer | null = null;

    for (const profile of cycle) {
      await setInspectorLighting(page, profile);
      await waitForAnimationFrames(page, 2);
      await expect(page.getByTestId('world-viewport')).toHaveAttribute(
        'data-lighting-profile',
        profile,
      );
      if (profile === 'mine') {
        minePng = await captureCanvasPng(page);
      }
    }

    expect(minePng).not.toBeNull();
    if (minePng) {
      assertCanvasChanged(outdoorStartPng, minePng, { minDiffRatio: 0.05 });
    }

    const outdoorEndPng = await captureCanvasPng(page);
    const wrapDiff = computeImageDiffRatio(outdoorStartPng, outdoorEndPng, {
      region: CENTER_VIEWPORT_CROP,
    });
    expect(
      wrapDiff,
      `Expected outdoor wrap-around to return near initial lighting (diff=${wrapDiff.toFixed(4)})`,
    ).toBeLessThan(0.12);

    errors.assertClean();
    errors.dispose();
  });
});

test.describe('Tier 2 — A04: High-DPI Rendering (deviceScaleFactor: 2)', () => {
  test.use({
    deviceScaleFactor: 2,
    viewport: { width: 1280, height: 720 },
  });

  test('T2-04-07: High-DPI deviceScaleFactor=2 renders crisp non-blank WebGL2 output with valid backing store', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
    await waitForAnimationFrames(page, 3);

    const metrics = await page.evaluate(() => {
      const canvas = document.querySelector('#game-canvas');
      if (!(canvas instanceof HTMLCanvasElement)) {
        return { dpr: window.devicePixelRatio, backingW: 0, backingH: 0, cssW: 0, cssH: 0 };
      }
      const rect = canvas.getBoundingClientRect();
      return {
        dpr: window.devicePixelRatio,
        backingW: canvas.width,
        backingH: canvas.height,
        cssW: rect.width,
        cssH: rect.height,
      };
    });

    expect(metrics.dpr).toBe(2);
    expect(metrics.backingW).toBeGreaterThanOrEqual(metrics.cssW);
    expect(metrics.backingH).toBeGreaterThanOrEqual(metrics.cssH);
    expect(metrics.cssW).toBeGreaterThan(1200);
    expect(metrics.cssH).toBeGreaterThan(680);

    await assertViewportAspectRatio(page, 'widescreen', 0.08);
    assertCanvasNonBlank(await captureCanvasPng(page), { minUniqueColors: 12 });

    errors.assertClean();
    errors.dispose();
  });
});
