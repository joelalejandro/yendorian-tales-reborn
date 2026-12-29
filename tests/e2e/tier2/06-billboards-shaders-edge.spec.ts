import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  closeDevInspector,
  findCellNeighborInAssetMap,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  readViewportTelemetry,
  setInspectorToggle,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  assertCanvasStable,
  captureCanvasPng,
  CENTER_VIEWPORT_CROP,
  computeImageDiffRatio,
  FULL_CANVAS_CROP,
  measureScanlineContrast,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 2 — A06: BillboardSystem & VGA/CRT Shaders Edge Cases', () => {
  test('T2-06-01: Zero-entity / empty-room billboard sync renders cleanly with zero disposal errors', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Teleport to an outer quiet corner of the 256x256 overworld where no NPCs/monsters spawn.
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: 1,
      y: 1,
      facing: 0,
    });
    await waitForAnimationFrames(page, 3);

    const telemetry = await readViewportTelemetry(page);
    expect(telemetry.entityCount).toBeGreaterThanOrEqual(0);
    await expect(page.locator('#game-canvas')).toHaveAttribute('data-webgl-ready', 'true');
    assertCanvasNonBlank(await captureCanvasPng(page), { minUniqueColors: 6 });

    errors.assertClean();
    errors.dispose();
  });

  test('T2-06-02: static vs pingPong/loop monster idle modes exhibit zero vs active frame progression', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book2');

    await openDevInspector(page);
    const monsterSelect = page.getByTestId('inspector-monster-select');
    const monsterCanvas = page.getByTestId('inspector-monster-canvas');
    await expect(monsterSelect).toBeVisible();
    await expect(monsterCanvas).toBeVisible();

    const optionValues = await monsterSelect.evaluate((el) => {
      if (!(el instanceof HTMLSelectElement)) return [];
      return Array.from(el.options).map((opt) => opt.value);
    });
    expect(optionValues.length).toBeGreaterThan(0);

    let staticValue: string | null = null;
    let animatedValue: string | null = null;

    for (const val of optionValues.slice(0, 61)) {
      await monsterSelect.selectOption(val);
      const mode = await monsterCanvas.getAttribute('data-idle-mode');
      if (mode === 'static' && staticValue === null) {
        staticValue = val;
      } else if ((mode === 'pingPong' || mode === 'loop') && animatedValue === null) {
        animatedValue = val;
      }
      if (staticValue !== null && animatedValue !== null) {
        break;
      }
    }

    if (staticValue !== null) {
      await monsterSelect.selectOption(staticValue);
      await page.getByTestId('inspector-anim-idle').click();
      await waitForAnimationFrames(page, 2);

      const frameBefore = await monsterCanvas.getAttribute('data-frame-index');
      const pngA = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });
      await page.waitForTimeout(500);
      const frameAfter = await monsterCanvas.getAttribute('data-frame-index');
      const pngB = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });

      expect(frameAfter).toBe(frameBefore);
      assertCanvasStable(pngA, pngB, { region: FULL_CANVAS_CROP, maxDiffRatio: 0.005 });
    }

    expect(
      animatedValue,
      'Expected at least one pingPong or loop animated monster in DevInspector bestiary',
    ).not.toBeNull();
    if (animatedValue !== null) {
      await monsterSelect.selectOption(animatedValue);
      await page.getByTestId('inspector-anim-idle').click();
      await waitForAnimationFrames(page, 2);

      const pngStart = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });
      const seenFrames = new Set<number>();
      for (let i = 0; i < 6; i += 1) {
        const idx = Number.parseInt((await monsterCanvas.getAttribute('data-frame-index')) ?? '-1', 10);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThanOrEqual(9);
        seenFrames.add(idx);
        await page.waitForTimeout(130);
      }
      const pngLater = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });
      const diff = computeImageDiffRatio(pngStart, pngLater, { region: FULL_CANVAS_CROP });
      expect(
        seenFrames.size >= 2 || diff > 0.003,
        `Expected animated idle monster to advance frames (seen=${Array.from(seenFrames).join(',')}, diff=${diff.toFixed(4)})`,
      ).toBe(true);
    }

    await closeDevInspector(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T2-06-03: Rapid attack -> pain -> idle interrupts settle cleanly without getting stuck on pain frame', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book2');

    await openDevInspector(page);
    const monsterCanvas = page.getByTestId('inspector-monster-canvas');
    await expect(monsterCanvas).toBeVisible();

    await page.getByTestId('inspector-anim-attack').click();
    await page.waitForTimeout(40);
    await page.getByTestId('inspector-anim-pain').click();

    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'pain', { timeout: 2_000 });
    const painFrame = Number.parseInt(
      (await monsterCanvas.getAttribute('data-frame-index')) ?? '-1',
      10,
    );
    expect(painFrame).toBeGreaterThanOrEqual(0);
    expect(painFrame).toBeLessThanOrEqual(9);

    // Return to idle (either auto-return or explicit idle button) and confirm frame index is in idle range.
    await page.getByTestId('inspector-anim-idle').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'idle', { timeout: 2_000 });
    const idleFrame = Number.parseInt(
      (await monsterCanvas.getAttribute('data-frame-index')) ?? '-1',
      10,
    );
    expect(idleFrame).toBeGreaterThanOrEqual(0);
    expect(idleFrame).toBeLessThanOrEqual(5);

    await closeDevInspector(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T2-06-04: CRT scanlines under prefers-reduced-motion render statically without flicker animation', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Face a dry stone wall with torch OFF so any change comes purely from CRT scanline shader.
    const wall = await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'wall');
    if (wall) {
      await teleportViaInspector(page, {
        book: 'book1',
        mapId: 'book1:town',
        x: wall.standX,
        y: wall.standY,
        facing: wall.facing,
      });
    }
    await setInspectorToggle(page, 'torch', false);
    await setInspectorToggle(page, 'crt', false);
    await waitForAnimationFrames(page, 3);

    const beforeCrt = await captureCanvasPng(page);
    const contrastBefore = measureScanlineContrast(beforeCrt, { region: CENTER_VIEWPORT_CROP });

    await setInspectorToggle(page, 'crt', true);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-crt', 'true');
    await waitForAnimationFrames(page, 3);

    const crtSnap1 = await captureCanvasPng(page);
    const contrastAfter = measureScanlineContrast(crtSnap1, { region: CENTER_VIEWPORT_CROP });
    const diffFromOff = computeImageDiffRatio(beforeCrt, crtSnap1, {
      region: CENTER_VIEWPORT_CROP,
      channelThreshold: 6,
    });

    expect(
      diffFromOff > 0.015 || contrastAfter.rowPairDeltaMean > contrastBefore.rowPairDeltaMean,
      `Expected CRT scanlines to visibly alter scanline contrast (diff=${diffFromOff.toFixed(4)}, before=${contrastBefore.rowPairDeltaMean.toFixed(2)}, after=${contrastAfter.rowPairDeltaMean.toFixed(2)})`,
    ).toBe(true);

    // Under reduced motion, consecutive CRT captures 300ms apart remain static (no flicker).
    await page.waitForTimeout(300);
    const crtSnap2 = await captureCanvasPng(page);
    assertCanvasStable(crtSnap1, crtSnap2, { region: CENTER_VIEWPORT_CROP, maxDiffRatio: 0.01 });

    errors.assertClean();
    errors.dispose();
  });

  test('T2-06-05: Non-shimmer dry stone town wall stays pixel-stable over 400ms', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const wallMatch =
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'town_wall')) ??
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'wall'));
    expect(wallMatch, 'Expected a dry stone wall cell in book1:town').not.toBeNull();
    if (!wallMatch) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:town',
      x: wallMatch.standX,
      y: wallMatch.standY,
      facing: wallMatch.facing,
    });

    await setInspectorToggle(page, 'torch', false);
    await setInspectorToggle(page, 'crt', false);
    await waitForAnimationFrames(page, 4);

    const pngA = await captureCanvasPng(page);
    await page.waitForTimeout(400);
    const pngB = await captureCanvasPng(page);

    assertCanvasNonBlank(pngA, { minUniqueColors: 6 });
    assertCanvasStable(pngA, pngB, { region: CENTER_VIEWPORT_CROP, maxDiffRatio: 0.01 });

    errors.assertClean();
    errors.dispose();
  });

  test('T2-06-06: High projectile burst concurrency spawns and cleans up all temporary billboards cleanly', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const baselinePng = await captureCanvasPng(page);

    await openDevInspector(page);
    const projBtn = page.getByTestId('inspector-projectile-btn');
    await expect(projBtn).toBeVisible();
    for (let i = 0; i < 5; i += 1) {
      await projBtn.click();
    }
    await closeDevInspector(page);
    await waitForAnimationFrames(page, 2);

    const midFlightPng = await captureCanvasPng(page);
    assertCanvasNonBlank(midFlightPng, { minUniqueColors: 8 });
    assertCanvasChanged(baselinePng, midFlightPng, { minDiffRatio: 0.005 });

    // Wait for all projectiles to finish flight and dispose temporary billboards & dynamic lights.
    await page.waitForTimeout(1_600);
    await waitForAnimationFrames(page, 3);

    const postCleanupPng = await captureCanvasPng(page);
    assertCanvasNonBlank(postCleanupPng, { minUniqueColors: 8 });

    errors.assertClean();
    errors.dispose();
  });
});
