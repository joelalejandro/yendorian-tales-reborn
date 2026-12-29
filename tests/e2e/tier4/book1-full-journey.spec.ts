import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  fetchAssetManifest,
  findCellNeighborInAssetMap,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  readHudPose,
  readViewportTelemetry,
  setInspectorToggle,
  teleportViaInspector,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import {
  assertAudioHealthy,
  assertCaveReverbEngaged,
  assertCrossfadeOrTrackSwitch,
  assertOpl2SynthActive,
  assertSfxTriggered,
  markAudioCheckpoint,
  installWebAudioSpy,
} from '../helpers/audio';
import { pressInteract, pressStep, pressTurn } from '../helpers/input';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  measureCanvasLuminance,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 4 — T4-01: Book I Full Multi-Layer Journey', () => {
  test('T4-01: Tome -> Overworld -> Town -> Mine (torch, rails, ore vein) -> Save & Reload restoration', async ({
    page,
  }) => {
    test.setTimeout(60_000);

    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    // 1. Open TomeLauncher & verify static asset manifest lists all 3 books and Book I layers
    await gotoApp(page);
    await waitForTomeReady(page);

    const manifest = await fetchAssetManifest(page);
    expect(manifest.version).toBe(1);
    expect(Object.keys(manifest.books).sort()).toEqual(['book1', 'book2', 'book3']);
    expect(manifest.books.book1.maps.length).toBeGreaterThanOrEqual(3);

    // 2. Launch Book I Overworld (WORLD.DAT)
    await launchBookFromTome(page, 'book1');
    const worldTelemetry = await readViewportTelemetry(page);
    expect(worldTelemetry.book).toBe('book1');
    expect(worldTelemetry.mapId).toBe('book1:world');
    expect(worldTelemetry.lightingProfile).toBe('outdoor');
    expect(worldTelemetry.musicMood).toBe('overworld');

    await assertOpl2SynthActive(page);
    const overworldCorridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 3);
    expect(overworldCorridor).not.toBeNull();
    if (!overworldCorridor) {
      throw new Error('Expected a 3-cell passable corridor in book1:world');
    }

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: overworldCorridor.startX,
      y: overworldCorridor.startY,
      facing: overworldCorridor.facing,
    });

    const overworldBeforePng = await captureCanvasPng(page);
    const overworldLum = assertCanvasNonBlank(overworldBeforePng);

    // Step forward and turn 90 degrees in Overworld
    await pressStep(page, 'forward');
    const afterStepPose = await readHudPose(page);
    const secondCell = overworldCorridor.cells[1];
    expect(secondCell).toBeDefined();
    if (secondCell) {
      expect(afterStepPose.x).toBe(secondCell.x);
      expect(afterStepPose.y).toBe(secondCell.y);
    }

    const overworldSteppedPng = await captureCanvasPng(page);
    assertCanvasChanged(overworldBeforePng, overworldSteppedPng, { minDiffRatio: 0.02 });

    await pressTurn(page, 'right');
    const afterTurnPose = await readHudPose(page);
    expect(afterTurnPose.facingIndex).toBe((overworldCorridor.facing + 1) % 4);
    const overworldTurnedPng = await captureCanvasPng(page);
    assertCanvasChanged(overworldSteppedPng, overworldTurnedPng, { minDiffRatio: 0.03 });

    // 3. Transition to Book I Town (Saccate) -> verify town lighting, mood crossfade & door interaction
    const townDoorTarget =
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'unlockedDoor')) ??
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'door')) ??
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'passable'));
    expect(townDoorTarget).not.toBeNull();
    if (!townDoorTarget) {
      throw new Error('Expected an accessible town cell in book1:town');
    }

    const townAudioCp = await markAudioCheckpoint(page);
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:town',
      x: townDoorTarget.standX,
      y: townDoorTarget.standY,
      facing: townDoorTarget.facing,
    });

    const townTelemetry = await readViewportTelemetry(page);
    expect(townTelemetry.mapId).toBe('book1:town');
    expect(townTelemetry.lightingProfile).toBe('town');
    expect(townTelemetry.musicMood).toBe('town');
    await assertCrossfadeOrTrackSwitch(page, townAudioCp);

    const townBeforeInteractPng = await captureCanvasPng(page);
    assertCanvasNonBlank(townBeforeInteractPng);
    assertCanvasChanged(overworldTurnedPng, townBeforeInteractPng, { minDiffRatio: 0.05 });

    await pressInteract(page, 'Space');
    const townAfterInteractPng = await captureCanvasPng(page);
    assertCanvasNonBlank(townAfterInteractPng);

    // 4. Transition to Book I Mine -> dark lighting, cave reverb, torch boost, rails & ore vein
    const mineVeinTarget =
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'vein')) ??
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'brokenRail')) ??
      (await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'passable'));
    expect(mineVeinTarget).not.toBeNull();
    if (!mineVeinTarget) {
      throw new Error('Expected an accessible mine cell in book1:mine');
    }

    const mineAudioCp = await markAudioCheckpoint(page);
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: mineVeinTarget.standX,
      y: mineVeinTarget.standY,
      facing: mineVeinTarget.facing,
    });

    // Ensure torch is initially OFF to measure baseline dark mine luminance
    const initialMineTel = await readViewportTelemetry(page);
    if (initialMineTel.torchLit) {
      await page.getByTestId('hud-torch-btn').click();
      await waitForAnimationFrames(page, 2);
    }

    const darkMineTel = await readViewportTelemetry(page);
    expect(darkMineTel.mapId).toBe('book1:mine');
    expect(darkMineTel.lightingProfile).toBe('mine');
    expect(darkMineTel.musicMood).toBe('mine');
    expect(darkMineTel.torchLit).toBe(false);
    expect(darkMineTel.reverbEnabled).toBe(true);
    await assertCrossfadeOrTrackSwitch(page, mineAudioCp);
    await assertCaveReverbEngaged(page);

    const mineDarkPng = await captureCanvasPng(page);
    const mineDarkLum = measureCanvasLuminance(mineDarkPng);
    expect(mineDarkLum.mean).toBeLessThan(overworldLum.mean);

    // Light the party torch via HUD toggle and verify luminance increases
    await page.getByTestId('hud-torch-btn').click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-torch-lit', 'true');
    await expect(page.getByTestId('hud-torch-btn')).toHaveAttribute('aria-pressed', 'true');
    await waitForAnimationFrames(page, 3);

    const mineLitPng = await captureCanvasPng(page);
    const mineLitLum = assertCanvasNonBlank(mineLitPng, { minStdDev: 1.5, minNonBgRatio: 0.03 });
    expect(mineLitLum.mean).toBeGreaterThan(mineDarkLum.mean);

    // Enable Mine Cart & Mining Tools to test rail-riding and vein extraction
    await setInspectorToggle(page, 'minecart', true);
    await setInspectorToggle(page, 'miningTools', true);

    const railCorridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:mine', 3, {
      predicate: 'intactRail',
    });
    if (railCorridor) {
      await teleportViaInspector(page, {
        book: 'book1',
        mapId: 'book1:mine',
        x: railCorridor.startX,
        y: railCorridor.startY,
        facing: railCorridor.facing,
      });
      await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-on-rail', 'true');
      await expect(page.getByTestId('hud-rail-indicator')).toBeVisible();
      const railTel = await readViewportTelemetry(page);
      expect(railTel.speedMult).toBeGreaterThanOrEqual(1.8);

      const railBeforePng = await captureCanvasPng(page);
      await pressStep(page, 'forward');
      const railAfterPng = await captureCanvasPng(page);
      assertCanvasChanged(railBeforePng, railAfterPng, { minDiffRatio: 0.02 });
    }

    // Return to mine vein target and extract ore/Nuore
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: mineVeinTarget.standX,
      y: mineVeinTarget.standY,
      facing: mineVeinTarget.facing,
    });
    const preMineInteractPng = await captureCanvasPng(page);
    const sfxCp = await markAudioCheckpoint(page);
    await pressInteract(page, 'Space');

    if (mineVeinTarget.targetCell.vein || mineVeinTarget.targetCell.railBroken) {
      await assertSfxTriggered(page, sfxCp, 1);
      const postMineInteractPng = await captureCanvasPng(page);
      assertCanvasChanged(preMineInteractPng, postMineInteractPng, { minDiffRatio: 0.005 });
      await expect(page.getByTestId('hud-status-log')).not.toHaveText('');
    }

    // 5. Create named save slot in Mine, reload page, and restore from TomeLauncher
    const preSavePose = await readHudPose(page);
    await page.getByTestId('hud-saves-btn').click();
    const saveDialog = page.getByTestId('save-dialog');
    await expect(saveDialog).toBeVisible();

    await page.getByTestId('save-name-input').fill('Book I Mine Expedition');
    await page.getByTestId('save-create-btn').click();

    const savedRow = page
      .getByTestId('save-slot-item')
      .filter({ hasText: 'Book I Mine Expedition' })
      .first();
    await expect(savedRow).toBeVisible();
    await page.getByTestId('save-dialog-close').click();
    await expect(saveDialog).toBeHidden();

    // Reload browser completely and restore saved expedition
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await expect(page.getByTestId('tome-continue')).toBeEnabled();

    await page.getByTestId('open-saves-btn').click();
    await expect(saveDialog).toBeVisible();
    const reloadedRow = page
      .getByTestId('save-slot-item')
      .filter({ hasText: 'Book I Mine Expedition' })
      .first();
    await expect(reloadedRow).toBeVisible();
    await reloadedRow.getByTestId('save-load-btn').click();

    await waitForWorldReady(page);
    const restoredTel = await readViewportTelemetry(page);
    expect(restoredTel.book).toBe('book1');
    expect(restoredTel.mapId).toBe('book1:mine');
    expect(restoredTel.poseX).toBe(preSavePose.x);
    expect(restoredTel.poseY).toBe(preSavePose.y);
    expect(restoredTel.poseFacing).toBe(preSavePose.facingIndex);
    expect(restoredTel.torchLit).toBe(true);

    const restoredPng = await captureCanvasPng(page);
    assertCanvasNonBlank(restoredPng, { minStdDev: 1.5, minNonBgRatio: 0.03 });
    await assertAudioHealthy(page);
    errors.assertClean();
  });
});
