import { expect, test } from '@playwright/test';
import {
  assertViewportAspectRatio,
  attachErrorCollectors,
  closeDevInspector,
  findCellNeighborInAssetMap,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  readViewportTelemetry,
  setInspectorToggle,
  setViewportModeUI,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import { clearBrowserStorage } from '../helpers/storage';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  computeImageDiffRatio,
  FULL_CANVAS_CROP,
  measureCanvasLuminance,
  TOP_SKY_CROP,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 1 — Area A04: WebGL2 SceneManager, Lighting, Fog & Skybox', () => {
  test.beforeEach(async ({ page }) => {
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
  });

  test('T1-04-01: Widescreen full-bleed viewport fills stage at 1280x720', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    const telemetry = await readViewportTelemetry(page);
    expect(telemetry.viewportMode).toBe('widescreen');

    const { width, height } = await assertViewportAspectRatio(page, 'widescreen');
    expect(width).toBeGreaterThanOrEqual(1270);
    expect(height).toBeGreaterThanOrEqual(710);

    const png = await captureCanvasPng(page);
    assertCanvasNonBlank(png, { minUniqueColors: 12, minNonBgRatio: 0.15 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-04-02: Classic 4:3 framed viewport mode enforces 4:3 aspect ratio', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    const widePng = await captureCanvasPng(page);
    await setViewportModeUI(page, 'classic43');

    const telemetry = await readViewportTelemetry(page);
    expect(telemetry.viewportMode).toBe('classic43');

    await assertViewportAspectRatio(page, 'classic43', 0.05);
    const classicPng = await captureCanvasPng(page);
    assertCanvasNonBlank(classicPng, { minUniqueColors: 10 });
    assertCanvasChanged(widePng, classicPng, { region: FULL_CANVAS_CROP, minDiffRatio: 0.05 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-04-03: Outdoor lighting profile renders bright open-sky skybox', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    const outdoorTelemetry = await readViewportTelemetry(page);
    expect(outdoorTelemetry.lightingProfile).toBe('outdoor');
    const outdoorPng = await captureCanvasPng(page);
    const outdoorSky = measureCanvasLuminance(outdoorPng, { region: TOP_SKY_CROP });

    const mineSpot = await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'wall');
    expect(mineSpot, 'Expected a passable cell facing a wall in book1:mine').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: mineSpot?.standX ?? 16,
      y: mineSpot?.standY ?? 16,
      facing: mineSpot?.facing ?? 0,
    });
    const mineTelemetry = await readViewportTelemetry(page);
    expect(mineTelemetry.lightingProfile).toBe('mine');
    const minePng = await captureCanvasPng(page);
    const mineCeiling = measureCanvasLuminance(minePng, { region: TOP_SKY_CROP });

    expect(
      outdoorSky.mean,
      `Expected outdoor top-sky luminance (${outdoorSky.mean.toFixed(1)}) > mine ceiling (${mineCeiling.mean.toFixed(1)}) + 15`,
    ).toBeGreaterThan(mineCeiling.mean + 15);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-04-04: Town lighting profile renders indoor/courtyard illumination', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    const outdoorPng = await captureCanvasPng(page);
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
    expect(telemetry.lightingProfile).toBe('town');
    expect(telemetry.mapId).toBe('book1:town');

    const townPng = await captureCanvasPng(page);
    assertCanvasNonBlank(townPng, { minUniqueColors: 10 });
    assertCanvasChanged(outdoorPng, townPng, { minDiffRatio: 0.15 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-04-05: Dark mine Exp2 fog obscures distant corridors', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    const outdoorPng = await captureCanvasPng(page);
    const outdoorStats = measureCanvasLuminance(outdoorPng);

    const mineCorridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:mine', 3);
    expect(mineCorridor, 'Expected a passable corridor in book1:mine').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: mineCorridor?.startX ?? 16,
      y: mineCorridor?.startY ?? 16,
      facing: mineCorridor?.facing ?? 0,
    });
    await setInspectorToggle(page, 'torch', false);

    const telemetry = await readViewportTelemetry(page);
    expect(telemetry.lightingProfile).toBe('mine');
    expect(telemetry.torchLit).toBe(false);

    const minePng = await captureCanvasPng(page);
    const mineStats = measureCanvasLuminance(minePng);

    assertCanvasChanged(outdoorPng, minePng, { minDiffRatio: 0.2 });
    expect(
      mineStats.mean,
      `Expected unlit mine luminance (${mineStats.mean.toFixed(1)}) < outdoor (${outdoorStats.mean.toFixed(1)})`,
    ).toBeLessThan(outdoorStats.mean);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-04-06: Party torch toggle illuminates dark mine corridor with warm light', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const mineWallSpot = await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'wall');
    expect(mineWallSpot, 'Expected a passable cell facing a mine wall').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: mineWallSpot?.standX ?? 16,
      y: mineWallSpot?.standY ?? 16,
      facing: mineWallSpot?.facing ?? 0,
    });

    await setInspectorToggle(page, 'torch', false);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-torch-lit', 'false');
    await waitForAnimationFrames(page, 3);
    const torchOffPng = await captureCanvasPng(page);
    const offStats = measureCanvasLuminance(torchOffPng);

    await setInspectorToggle(page, 'torch', true);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-torch-lit', 'true');
    await waitForAnimationFrames(page, 3);
    const torchOnPng = await captureCanvasPng(page);
    const onStats = measureCanvasLuminance(torchOnPng);

    assertCanvasChanged(torchOffPng, torchOnPng, { minDiffRatio: 0.05 });
    expect(
      onStats.mean,
      `Expected torch ON mean luminance (${onStats.mean.toFixed(2)}) > torch OFF (${offStats.mean.toFixed(2)})`,
    ).toBeGreaterThan(offStats.mean);
    expect(
      onStats.meanR,
      `Expected warm torch red channel (${onStats.meanR.toFixed(2)}) > blue channel (${onStats.meanB.toFixed(2)})`,
    ).toBeGreaterThan(onStats.meanB);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-04-07: Dynamic spell point light flash updates scene luminance and decays', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const mineWallSpot = await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'wall');
    expect(mineWallSpot, 'Expected a passable cell facing a mine wall for spell light').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: mineWallSpot?.standX ?? 16,
      y: mineWallSpot?.standY ?? 16,
      facing: mineWallSpot?.facing ?? 0,
    });
    await setInspectorToggle(page, 'torch', false);
    await waitForAnimationFrames(page, 3);
    const beforePng = await captureCanvasPng(page);

    await openDevInspector(page);
    await page.getByTestId('inspector-spell-light-btn').click();
    await closeDevInspector(page);
    await waitForAnimationFrames(page, 2);
    const duringPng = await captureCanvasPng(page);

    const flashDiff = computeImageDiffRatio(beforePng, duringPng);
    expect(
      flashDiff,
      `Expected spell light burst diffRatio >= 0.02, got ${flashDiff.toFixed(4)}`,
    ).toBeGreaterThanOrEqual(0.02);

    // Wait for dynamic spell light to decay back to baseline
    await page.waitForTimeout(1_400);
    await waitForAnimationFrames(page, 3);
    const afterPng = await captureCanvasPng(page);
    const decayDiff = computeImageDiffRatio(beforePng, afterPng);

    expect(
      decayDiff,
      `Expected decayed frame diff (${decayDiff.toFixed(4)}) < peak flash diff (${flashDiff.toFixed(4)})`,
    ).toBeLessThan(flashDiff);

    errors.assertClean();
    errors.dispose();
  });
});
