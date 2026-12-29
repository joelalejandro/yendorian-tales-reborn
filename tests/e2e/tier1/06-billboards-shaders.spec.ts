import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  closeDevInspector,
  findCellNeighborInAssetMap,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  readViewportTelemetry,
  setInspectorToggle,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import { pressTurn } from '../helpers/input';
import { clearBrowserStorage } from '../helpers/storage';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  assertCanvasStable,
  captureCanvasPng,
  computeImageDiffRatio,
  FULL_CANVAS_CROP,
  measureScanlineContrast,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 1 — Area A06: BillboardSystem, 10-Frame Monsters, NPCs & VGA/CRT Shaders', () => {
  test.beforeEach(async ({ page }) => {
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
  });

  test('T1-06-01: Y-locked monster billboard faces camera across turns', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await launchBookFromTome(page, 'book2');

    const telemetry = await readViewportTelemetry(page);
    expect(telemetry.entityCount).toBeGreaterThanOrEqual(1);

    await waitForAnimationFrames(page, 3);
    const frontPng = await captureCanvasPng(page);
    assertCanvasNonBlank(frontPng, { minUniqueColors: 12 });

    // Turn 180 degrees away so billboard leaves view
    await pressTurn(page, 'right');
    await pressTurn(page, 'right');
    const backPng = await captureCanvasPng(page);
    assertCanvasChanged(frontPng, backPng, { minDiffRatio: 0.1 });

    // Turn 180 degrees back and verify scene/billboard returns facing camera upright
    await pressTurn(page, 'left');
    await pressTurn(page, 'left');
    const restoredPng = await captureCanvasPng(page);
    assertCanvasStable(frontPng, restoredPng, { maxDiffRatio: 0.08 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-06-02: 10-frame monster idle animation advances over time', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await launchBookFromTome(page, 'book2');
    await openDevInspector(page);

    const monsterSelect = page.getByTestId('inspector-monster-select');
    const monsterCanvas = page.getByTestId('inspector-monster-canvas');
    await expect(monsterSelect).toBeVisible();
    await expect(monsterCanvas).toBeVisible();

    // Find an animated monster (idleMode !== 'static') if first one is static
    const optionValues = await monsterSelect.evaluate((el) =>
      el instanceof HTMLSelectElement ? Array.from(el.options).map((o) => o.value) : [],
    );
    expect(optionValues.length).toBeGreaterThan(0);

    for (const val of optionValues.slice(0, 20)) {
      await monsterSelect.selectOption(val);
      await waitForAnimationFrames(page, 2);
      const idleMode = await monsterCanvas.getAttribute('data-idle-mode');
      if (idleMode === 'loop' || idleMode === 'pingPong') {
        break;
      }
    }

    await page.getByTestId('inspector-anim-idle').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'idle');

    const firstFrameIdx = await monsterCanvas.getAttribute('data-frame-index');
    const firstPng = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });
    assertCanvasNonBlank(firstPng, { region: FULL_CANVAS_CROP, minUniqueColors: 4 });

    await page.waitForTimeout(650);
    await waitForAnimationFrames(page, 2);

    const secondFrameIdx = await monsterCanvas.getAttribute('data-frame-index');
    const secondPng = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });
    const diff = computeImageDiffRatio(firstPng, secondPng, {
      region: FULL_CANVAS_CROP,
      channelThreshold: 8,
    });

    expect(
      diff > 0.005 || firstFrameIdx !== secondFrameIdx,
      `Expected idle animation frame progression (diff=${diff.toFixed(4)}, frames ${firstFrameIdx} -> ${secondFrameIdx})`,
    ).toBe(true);

    await closeDevInspector(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T1-06-03: Monster attack and pain animation states render distinct frames', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await launchBookFromTome(page, 'book2');
    await openDevInspector(page);

    const monsterCanvas = page.getByTestId('inspector-monster-canvas');
    await expect(monsterCanvas).toBeVisible();

    await page.getByTestId('inspector-anim-idle').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'idle');
    await waitForAnimationFrames(page, 2);
    const idlePng = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });

    await page.getByTestId('inspector-anim-attack').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'attack');
    await waitForAnimationFrames(page, 2);
    const attackPng = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });

    await page.getByTestId('inspector-anim-pain').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'pain');
    await waitForAnimationFrames(page, 2);
    const painPng = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });

    assertCanvasChanged(idlePng, attackPng, { region: FULL_CANVAS_CROP, minDiffRatio: 0.01 });
    assertCanvasChanged(attackPng, painPng, { region: FULL_CANVAS_CROP, minDiffRatio: 0.01 });

    await closeDevInspector(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T1-06-04: Ghost/Titan 0x80 50% translucency alpha blending renders distinctly', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await launchBookFromTome(page, 'book2');
    await openDevInspector(page);

    const monsterSelect = page.getByTestId('inspector-monster-select');
    const monsterCanvas = page.getByTestId('inspector-monster-canvas');

    const options = await monsterSelect.evaluate((el) =>
      el instanceof HTMLSelectElement
        ? Array.from(el.options).map((o) => ({ value: o.value, label: o.textContent ?? '' }))
        : [],
    );
    expect(options.length).toBeGreaterThan(1);

    let opaqueValue: string | null = null;
    let translucentValue: string | null = null;

    for (const opt of options) {
      await monsterSelect.selectOption(opt.value);
      const isTrans = await monsterCanvas.getAttribute('data-translucent');
      if (isTrans === 'true' && !translucentValue) {
        translucentValue = opt.value;
      } else if (isTrans === 'false' && !opaqueValue) {
        opaqueValue = opt.value;
      }
      if (opaqueValue && translucentValue) {
        break;
      }
    }

    expect(opaqueValue, 'Expected at least one opaque monster in bestiary').not.toBeNull();
    expect(
      translucentValue,
      'Expected at least one 0x80 translucent monster (Ghost/Titan) in bestiary',
    ).not.toBeNull();

    await monsterSelect.selectOption(opaqueValue ?? '');
    await waitForAnimationFrames(page, 2);
    await expect(monsterCanvas).toHaveAttribute('data-translucent', 'false');
    const opaquePng = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });

    await monsterSelect.selectOption(translucentValue ?? '');
    await waitForAnimationFrames(page, 2);
    await expect(monsterCanvas).toHaveAttribute('data-translucent', 'true');
    const translucentPng = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });

    assertCanvasNonBlank(translucentPng, { region: FULL_CANVAS_CROP, minUniqueColors: 4 });
    assertCanvasChanged(opaquePng, translucentPng, {
      region: FULL_CANVAS_CROP,
      minDiffRatio: 0.01,
    });

    await closeDevInspector(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T1-06-05: 2D town NPC billboard renders in Book I town', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await launchBookFromTome(page, 'book1');

    const townSpot = await findPassableCorridorInAssetMap(page, 'book1', 'book1:town', 2);
    expect(townSpot, 'Expected a passable corridor in book1:town').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:town',
      x: townSpot?.startX ?? 16,
      y: townSpot?.startY ?? 16,
      facing: townSpot?.facing ?? 0,
    });

    const telemetry = await readViewportTelemetry(page);
    expect(telemetry.mapId).toBe('book1:town');
    expect(telemetry.entityCount).toBeGreaterThanOrEqual(1);

    const townPng = await captureCanvasPng(page);
    assertCanvasNonBlank(townPng, { minUniqueColors: 12, minNonBgRatio: 0.15 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-06-06: Projectile billboard with dynamic colored light animates and cleans up', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await launchBookFromTome(page, 'book1');

    const mineCorridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:mine', 3);
    expect(mineCorridor, 'Expected a passable corridor in book1:mine for projectile test').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: mineCorridor?.startX ?? 16,
      y: mineCorridor?.startY ?? 16,
      facing: mineCorridor?.facing ?? 0,
    });
    await setInspectorToggle(page, 'torch', false);
    await waitForAnimationFrames(page, 3);

    const beforePng = await captureCanvasPng(page);

    await openDevInspector(page);
    await page.getByTestId('inspector-projectile-btn').click();
    await closeDevInspector(page);

    await waitForAnimationFrames(page, 2);
    const frame1 = await captureCanvasPng(page);
    await page.waitForTimeout(120);
    await waitForAnimationFrames(page, 2);
    const frame2 = await captureCanvasPng(page);

    assertCanvasChanged(beforePng, frame1, { minDiffRatio: 0.01 });
    assertCanvasChanged(frame1, frame2, { minDiffRatio: 0.005 });

    // Wait for projectile impact & disposal
    await page.waitForTimeout(1_400);
    await waitForAnimationFrames(page, 2);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-06-07: VGA water/portal shimmer & optional CRT scanline shader', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await launchBookFromTome(page, 'book1');

    const shimmerTarget =
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:world', 'water')) ??
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:world', 'portal'));
    expect(shimmerTarget, 'Expected a Book I water or portal cell for shimmer test').not.toBeNull();
    if (!shimmerTarget) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: shimmerTarget.standX,
      y: shimmerTarget.standY,
      facing: shimmerTarget.facing,
    });

    await waitForAnimationFrames(page, 2);
    const shimmerA = await captureCanvasPng(page);
    await page.waitForTimeout(550);
    await waitForAnimationFrames(page, 2);
    const shimmerB = await captureCanvasPng(page);

    const shimmerDiff = computeImageDiffRatio(shimmerA, shimmerB, { channelThreshold: 4 });
    expect(
      shimmerDiff,
      `Expected animated water/portal palette shimmer diff > 0.001, got ${shimmerDiff.toFixed(5)}`,
    ).toBeGreaterThan(0.001);

    // Toggle CRT scanline shader ON and verify alternating scanline contrast rises
    await setInspectorToggle(page, 'crt', false);
    const crtOffPng = await captureCanvasPng(page);
    const offContrast = measureScanlineContrast(crtOffPng);

    await setInspectorToggle(page, 'crt', true);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-crt', 'true');
    await waitForAnimationFrames(page, 3);
    const crtOnPng = await captureCanvasPng(page);
    const onContrast = measureScanlineContrast(crtOnPng);

    assertCanvasChanged(crtOffPng, crtOnPng, { minDiffRatio: 0.03 });
    expect(onContrast.rowPairDeltaMean).toBeGreaterThan(offContrast.rowPairDeltaMean);

    errors.assertClean();
    errors.dispose();
  });
});
