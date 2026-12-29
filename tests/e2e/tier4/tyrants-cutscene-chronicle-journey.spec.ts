import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  closeDevInspector,
  fetchAssetManifest,
  findCellNeighborInAssetMap,
  findPassableCorridorInAssetMap,
  gotoApp,
  openDevInspector,
  readViewportTelemetry,
  returnToTomeLauncher,
  teleportViaInspector,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import { assertAudioHealthy, installWebAudioSpy } from '../helpers/audio';
import { createValidChronicleFixture, uploadJsonFile } from '../helpers/storage';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  FULL_CANVAS_CROP,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 4 — T4-03: Tyrants of Thaine Cutscene, Exploration & Chronicle Journey', () => {
  test('T4-03: Tyrants 318x198 intro cutscene w/ audio & subtitles -> 168x800 multi-block exploration -> PartyChronicle creation & reload survival', async ({
    page,
  }) => {
    test.setTimeout(60_000);

    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    // 1. Open TomeLauncher & verify Tyrants of Thaine 168x800 manifest dimensions
    await gotoApp(page);
    await waitForTomeReady(page);

    const manifest = await fetchAssetManifest(page);
    const tyrantsMap = manifest.books.book3.maps[0];
    expect(tyrantsMap).toBeDefined();
    if (tyrantsMap) {
      expect([tyrantsMap.width, tyrantsMap.height].sort((a, b) => a - b)).toEqual([168, 800]);
    }

    // 2. Launch Tyrants intro cutscene -> verify 318x198 painting, subtitles, pause/resume, audio
    await page.getByTestId('cutscene-book3').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'cutscene', {
      timeout: 10_000,
    });
    const cutscenePlayer = page.getByTestId('cutscene-player');
    await expect(cutscenePlayer).toBeVisible();
    await expect(cutscenePlayer).toHaveAttribute('data-book', 'book3');

    const cutsceneImage = page.getByTestId('cutscene-image');
    await expect(cutsceneImage).toBeVisible();
    await waitForAnimationFrames(page, 3);

    const imgBox = await cutsceneImage.boundingBox();
    expect(imgBox).not.toBeNull();
    if (imgBox) {
      const ratio = imgBox.width / Math.max(1, imgBox.height);
      const targetRatio = 318 / 198;
      expect(Math.abs(ratio - targetRatio)).toBeLessThanOrEqual(0.12);
    }

    const cutscenePng = await captureCanvasPng(page, '[data-testid="cutscene-image"]');
    assertCanvasNonBlank(cutscenePng, { region: FULL_CANVAS_CROP, minStdDev: 2.0, minNonBgRatio: 0.05 });

    const subtitle = page.getByTestId('cutscene-subtitle');
    await expect(subtitle).toBeVisible();
    await expect(subtitle).not.toHaveText('');

    const slideIndicator = page.getByTestId('cutscene-slide-indicator');
    await expect(slideIndicator).toBeVisible();
    const totalSlides = Number.parseInt(
      (await slideIndicator.getAttribute('data-slide-total')) ?? '0',
      10,
    );
    expect(totalSlides).toBeGreaterThanOrEqual(1);

    await assertAudioHealthy(page);

    // Pause and Resume cutscene cleanly
    const pauseBtn = page.getByTestId('cutscene-pause-btn');
    await pauseBtn.click();
    await expect(cutscenePlayer).toHaveAttribute('data-paused', 'true');
    await expect(pauseBtn).toHaveAttribute('aria-pressed', 'true');

    await pauseBtn.click();
    await expect(cutscenePlayer).toHaveAttribute('data-paused', 'false');
    await expect(pauseBtn).toHaveAttribute('aria-pressed', 'false');

    // Advance slide if multi-slide, then skip cleanly into Tyrants world
    if (totalSlides > 1) {
      await page.getByTestId('cutscene-next-btn').click();
      await waitForAnimationFrames(page, 2);
    }

    await page.getByTestId('cutscene-skip-btn').click();
    await waitForWorldReady(page);
    await expect(page.getByTestId('cutscene-player')).toBeHidden();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book3');

    // 3. Explore Tyrants 168x800 across 2 distinct blocks
    const blockACorridor = await findPassableCorridorInAssetMap(page, 'book3', 'book3:world', 2);
    expect(blockACorridor).not.toBeNull();
    if (!blockACorridor) {
      throw new Error('Expected a passable corridor in Tyrants block A');
    }

    const blockBMatch = await findCellNeighborInAssetMap(
      page,
      'book3',
      'book3:world',
      (cell) =>
        cell.passable &&
        !cell.water &&
        !cell.portal &&
        (Math.abs(cell.x - blockACorridor.startX) >= 48 ||
          Math.abs(cell.y - blockACorridor.startY) >= 48),
    );
    expect(blockBMatch).not.toBeNull();
    if (!blockBMatch) {
      throw new Error('Expected a second distant passable block in Tyrants 168x800 world');
    }

    await teleportViaInspector(page, {
      book: 'book3',
      mapId: 'book3:world',
      x: blockACorridor.startX,
      y: blockACorridor.startY,
      facing: blockACorridor.facing,
    });
    const blockAPng = await captureCanvasPng(page);
    assertCanvasNonBlank(blockAPng);

    await openDevInspector(page);
    await expect(page.getByTestId('inspector-cell-flags')).toHaveAttribute('data-cell-passable', 'true');
    const blockAKind = await page.getByTestId('inspector-cell-flags').getAttribute('data-cell-kind');
    expect(blockAKind).toBeTruthy();

    await teleportViaInspector(page, {
      book: 'book3',
      mapId: 'book3:world',
      x: blockBMatch.standX,
      y: blockBMatch.standY,
      facing: blockBMatch.facing,
      keepOpen: true,
    });
    await expect(page.getByTestId('inspector-cell-flags')).toHaveAttribute('data-cell-passable', 'true');
    await closeDevInspector(page);

    const blockBTel = await readViewportTelemetry(page);
    expect(blockBTel.book).toBe('book3');
    expect(blockBTel.poseX).toBe(blockBMatch.standX);
    expect(blockBTel.poseY).toBe(blockBMatch.standY);

    const blockBPng = await captureCanvasPng(page);
    assertCanvasNonBlank(blockBPng);
    assertCanvasChanged(blockAPng, blockBPng, { minDiffRatio: 0.03 });

    // 4. Return to TomeLauncher -> create & import Tyrants PartyChronicle -> reload & verify survival
    await returnToTomeLauncher(page);
    await page.getByTestId('open-chronicles-btn').click();
    const chroniclesDialog = page.getByTestId('chronicles-dialog');
    await expect(chroniclesDialog).toBeVisible();

    // Create a Chronicle through the UI button
    await page.getByTestId('chronicle-create-btn').click();
    await expect
      .poll(async () => page.getByTestId('chronicle-item').count(), { timeout: 5_000 })
      .toBeGreaterThanOrEqual(1);

    // Also import a named Tyrants PartyChronicle to verify 4 heroes + deeds metadata survival
    const tyrantsChronicle = createValidChronicleFixture({
      id: 'chronicle-tyrants-e2e',
      partyName: 'Liberators of Thaine',
      completedBook: 'book3',
      deeds: ['Defeated the Tyrants of Thaine', 'Freed the Citadel of Yendor'],
    });
    await uploadJsonFile(
      page,
      page.getByTestId('chronicle-import-input'),
      tyrantsChronicle,
      'tyrants-chronicle.json',
    );

    const importedItem = page
      .getByTestId('chronicle-item')
      .filter({ hasText: 'Liberators of Thaine' })
      .first();
    await expect(importedItem).toBeVisible({ timeout: 5_000 });
    await expect(importedItem).toHaveAttribute('data-completed-book', 'book3');

    await page.getByTestId('chronicles-dialog-close').click();
    await expect(chroniclesDialog).toBeHidden();

    // Reload browser and confirm PartyChronicle survives in IndexedDB intact
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await page.getByTestId('open-chronicles-btn').click();
    await expect(chroniclesDialog).toBeVisible();

    const survivedItem = page
      .getByTestId('chronicle-item')
      .filter({ hasText: 'Liberators of Thaine' })
      .first();
    await expect(survivedItem).toBeVisible();
    await expect(survivedItem).toHaveAttribute('data-completed-book', 'book3');
    const chronicleText = (await survivedItem.textContent()) ?? '';
    expect(chronicleText).toContain('Aldric');
    expect(chronicleText).toContain('Defeated the Tyrants of Thaine');

    await page.getByTestId('chronicles-dialog-close').click();
    errors.assertClean();
  });
});
