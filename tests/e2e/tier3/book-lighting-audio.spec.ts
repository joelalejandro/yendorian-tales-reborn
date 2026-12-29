import { expect, test } from '@playwright/test';
import type { LightingProfile } from '../../../src/engine/types';
import {
  attachErrorCollectors,
  closeSettingsDialog,
  findCellNeighborInAssetMap,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  openSettingsDialog,
  readViewportTelemetry,
  returnToTomeLauncher,
  setInspectorLighting,
  setInspectorToggle,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import {
  assertAudioHealthy,
  assertCrossfadeOrTrackSwitch,
  assertGainReached,
  assertOpl2SynthActive,
  getAudioTelemetry,
  installWebAudioSpy,
  markAudioCheckpoint,
} from '../helpers/audio';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  computeImageDiffRatio,
  measureCanvasLuminance,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 3 — Book Switching, Lighting Profiles & OPL2 Audio Interactions', () => {
  test('T3-01: book switching (book1 -> book2 -> book3) updates lighting, renders distinct frames, and crossfades OPL2 without leaking worklets', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    await gotoApp(page);
    await waitForTomeReady(page);

    await launchBookFromTome(page, 'book1');
    const b1Telemetry = await readViewportTelemetry(page);
    expect(b1Telemetry.book).toBe('book1');
    expect(b1Telemetry.mapId).toBe('book1:world');
    expect(b1Telemetry.lightingProfile).toBe('outdoor');
    expect(b1Telemetry.loadedChunks).toBeGreaterThanOrEqual(1);

    await assertOpl2SynthActive(page);
    const b1Png = await captureCanvasPng(page);
    assertCanvasNonBlank(b1Png);

    // Switch to Book I: Chapter 2
    const cpBook2 = await markAudioCheckpoint(page);
    await returnToTomeLauncher(page);
    await launchBookFromTome(page, 'book2');

    const b2Telemetry = await readViewportTelemetry(page);
    expect(b2Telemetry.book).toBe('book2');
    expect(b2Telemetry.mapId).toBe('book2:world');
    expect(b2Telemetry.loadedChunks).toBeGreaterThanOrEqual(1);

    await assertCrossfadeOrTrackSwitch(page, cpBook2);
    const b2Png = await captureCanvasPng(page);
    assertCanvasNonBlank(b2Png);
    assertCanvasChanged(b1Png, b2Png, { minDiffRatio: 0.05 });

    // Switch to Book III: The Tyrants of Thaine
    const cpBook3 = await markAudioCheckpoint(page);
    await returnToTomeLauncher(page);
    await launchBookFromTome(page, 'book3');

    const b3Telemetry = await readViewportTelemetry(page);
    expect(b3Telemetry.book).toBe('book3');
    expect(b3Telemetry.mapId).toBe('book3:world');
    expect(b3Telemetry.loadedChunks).toBeGreaterThanOrEqual(1);

    await assertCrossfadeOrTrackSwitch(page, cpBook3);
    const b3Png = await captureCanvasPng(page);
    assertCanvasNonBlank(b3Png);
    assertCanvasChanged(b2Png, b3Png, { minDiffRatio: 0.05 });

    // Confirm OPL2 AudioWorkletNode count did not leak unboundedly across 3 book switches
    const audioTelemetry = await assertAudioHealthy(page);
    const activeWorklets = audioTelemetry.workletNodes.filter(
      (node) => node.connected && !node.disconnected,
    );
    expect(activeWorklets.length).toBeGreaterThanOrEqual(1);
    expect(activeWorklets.length).toBeLessThanOrEqual(2);

    errors.assertClean();
  });

  test('T3-02: Book I layers (WORLD -> TOWN -> MINE) update luminance and crossfade OPL2 mood (overworld -> town -> mine)', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
    await assertOpl2SynthActive(page);

    const townSpot =
      (await findPassableCorridorInAssetMap(page, 'book1', 'book1:town', 2)) ??
      null;
    const townFallback = townSpot
      ? null
      : await findCellNeighborInAssetMap(page, 'book1', 'book1:town', 'passable');
    const townCoords = townSpot
      ? { x: townSpot.startX, y: townSpot.startY, facing: townSpot.facing }
      : townFallback
        ? { x: townFallback.standX, y: townFallback.standY, facing: townFallback.facing }
        : null;
    expect(townCoords, 'Expected a passable cell in book1:town').not.toBeNull();

    const mineSpot =
      (await findPassableCorridorInAssetMap(page, 'book1', 'book1:mine', 2)) ??
      null;
    const mineFallback = mineSpot
      ? null
      : await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'passable');
    const mineCoords = mineSpot
      ? { x: mineSpot.startX, y: mineSpot.startY, facing: mineSpot.facing }
      : mineFallback
        ? { x: mineFallback.standX, y: mineFallback.standY, facing: mineFallback.facing }
        : null;
    expect(mineCoords, 'Expected a passable cell in book1:mine').not.toBeNull();

    // Layer 1: WORLD (outdoor + overworld mood)
    await setInspectorToggle(page, 'torch', false);
    const worldTelemetry = await readViewportTelemetry(page);
    expect(worldTelemetry.mapId).toBe('book1:world');
    expect(worldTelemetry.lightingProfile).toBe('outdoor');
    expect(worldTelemetry.musicMood).toBe('overworld');

    const worldPng = await captureCanvasPng(page);
    const worldLum = assertCanvasNonBlank(worldPng);

    // Layer 2: TOWN (town lighting + town mood)
    const cpTown = await markAudioCheckpoint(page);
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:town',
      x: townCoords!.x,
      y: townCoords!.y,
      facing: townCoords!.facing,
    });
    await assertCrossfadeOrTrackSwitch(page, cpTown);

    const townTelemetry = await readViewportTelemetry(page);
    expect(townTelemetry.mapId).toBe('book1:town');
    expect(townTelemetry.lightingProfile).toBe('town');
    expect(townTelemetry.musicMood).toBe('town');

    const townPng = await captureCanvasPng(page);
    assertCanvasNonBlank(townPng);
    assertCanvasChanged(worldPng, townPng, { minDiffRatio: 0.05 });

    // Layer 3: MINE (dark mine lighting with torch off + mine mood)
    const cpMine = await markAudioCheckpoint(page);
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: mineCoords!.x,
      y: mineCoords!.y,
      facing: mineCoords!.facing,
    });
    await setInspectorToggle(page, 'torch', false);
    await assertCrossfadeOrTrackSwitch(page, cpMine);

    const mineTelemetry = await readViewportTelemetry(page);
    expect(mineTelemetry.mapId).toBe('book1:mine');
    expect(mineTelemetry.lightingProfile).toBe('mine');
    expect(mineTelemetry.musicMood).toBe('mine');
    expect(mineTelemetry.torchLit).toBe(false);

    const minePng = await captureCanvasPng(page);
    const mineLum = measureCanvasLuminance(minePng);
    assertCanvasNonBlank(minePng, { minStdDev: 0.5, minNonBgRatio: 0.02 });
    expect(
      mineLum.mean,
      `Expected dark Book I MINE luminance (${mineLum.mean.toFixed(2)}) < outdoor WORLD (${worldLum.mean.toFixed(2)})`,
    ).toBeLessThan(worldLum.mean);

    await assertAudioHealthy(page);
    errors.assertClean();
  });

  test('T3-03: lighting profile overrides alter canvas pixels while audio stays muted, then unmute restores configured volume', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
    await assertOpl2SynthActive(page);

    // Configure explicit musicVolume=0.75 and mute audio via Settings dialog
    await openSettingsDialog(page);
    const volumeSlider = page.getByTestId('setting-music-volume');
    await volumeSlider.fill('0.75');
    await volumeSlider.dispatchEvent('input');
    await volumeSlider.dispatchEvent('change');

    const muteCp = await markAudioCheckpoint(page);
    await page.getByTestId('setting-mute').setChecked(true);
    await closeSettingsDialog(page);

    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-muted', 'true');
    await assertGainReached(page, 0, muteCp, 0.05);

    // Keep torch off so mine/dungeon lighting shifts are pronounced
    await setInspectorToggle(page, 'torch', false);
    const postMuteCp = await markAudioCheckpoint(page);

    const profiles: readonly LightingProfile[] = ['outdoor', 'town', 'mine', 'dungeon'];
    const captures: Partial<Record<LightingProfile, Buffer>> = {};

    for (const profile of profiles) {
      await setInspectorLighting(page, profile);
      await waitForAnimationFrames(page, 2);
      const telemetry = await readViewportTelemetry(page);
      expect(telemetry.lightingProfile).toBe(profile);
      expect(telemetry.muted).toBe(true);

      const png = await captureCanvasPng(page);
      assertCanvasNonBlank(png, { minStdDev: 0.5, minNonBgRatio: 0.02 });
      captures[profile] = png;
    }

    const outdoorPng = captures.outdoor!;
    const townPng = captures.town!;
    const minePng = captures.mine!;
    const dungeonPng = captures.dungeon!;

    assertCanvasChanged(outdoorPng, minePng, { minDiffRatio: 0.03 });
    assertCanvasChanged(outdoorPng, dungeonPng, { minDiffRatio: 0.03 });
    assertCanvasChanged(townPng, dungeonPng, { minDiffRatio: 0.02 });

    // Verify no gain event unmuted audio during the lighting profile cycle
    const mutedSnapshot = await getAudioTelemetry(page);
    const nonZeroWhileMuted = mutedSnapshot.gainEvents.filter(
      (ev) => ev.timestamp >= postMuteCp && ev.value > 0.05,
    );
    expect(
      nonZeroWhileMuted,
      `Expected audio gain to stay muted (<= 0.05) across lighting switches, got: ${JSON.stringify(nonZeroWhileMuted)}`,
    ).toEqual([]);

    // Unmute via Settings dialog and confirm gain restores toward configured 0.75
    const unmuteCp = await markAudioCheckpoint(page);
    await openSettingsDialog(page);
    await page.getByTestId('setting-mute').setChecked(false);
    await closeSettingsDialog(page);

    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-muted', 'false');
    await assertGainReached(page, 0.75, unmuteCp, 0.15);

    await assertAudioHealthy(page);
    errors.assertClean();
  });

  test('T3-04: cross-book round-trip (book1 -> book2 -> book3 -> book1) disposes and re-streams 32x32 chunks with zero WebGL context loss', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Track any webglcontextlost events on #game-canvas during the entire round-trip
    await page.evaluate(() => {
      const win = window as unknown as Record<string, number>;
      win['__ytContextLostCount'] = 0;
      const canvas = document.querySelector('#game-canvas');
      canvas?.addEventListener('webglcontextlost', () => {
        win['__ytContextLostCount'] = (win['__ytContextLostCount'] ?? 0) + 1;
      });
    });

    const initialPose = await readViewportTelemetry(page);
    expect(initialPose.book).toBe('book1');
    expect(initialPose.loadedChunks).toBeGreaterThanOrEqual(1);
    const initialBook1Png = await captureCanvasPng(page);
    assertCanvasNonBlank(initialBook1Png);

    const b2Corridor = await findPassableCorridorInAssetMap(page, 'book2', 'book2:world', 2);
    const b2Fallback = b2Corridor
      ? null
      : await findCellNeighborInAssetMap(page, 'book2', 'book2:world', 'passable');
    const b2Coords = b2Corridor
      ? { x: b2Corridor.startX, y: b2Corridor.startY, facing: b2Corridor.facing }
      : b2Fallback
        ? { x: b2Fallback.standX, y: b2Fallback.standY, facing: b2Fallback.facing }
        : null;
    expect(b2Coords, 'Expected passable cell in book2:world').not.toBeNull();

    const b3Corridor = await findPassableCorridorInAssetMap(page, 'book3', 'book3:world', 2);
    const b3Fallback = b3Corridor
      ? null
      : await findCellNeighborInAssetMap(page, 'book3', 'book3:world', 'passable');
    const b3Coords = b3Corridor
      ? { x: b3Corridor.startX, y: b3Corridor.startY, facing: b3Corridor.facing }
      : b3Fallback
        ? { x: b3Fallback.standX, y: b3Fallback.standY, facing: b3Fallback.facing }
        : null;
    expect(b3Coords, 'Expected passable cell in book3:world').not.toBeNull();

    // Hop 1: book1 -> book2
    await teleportViaInspector(page, {
      book: 'book2',
      mapId: 'book2:world',
      x: b2Coords!.x,
      y: b2Coords!.y,
      facing: b2Coords!.facing,
    });
    const b2Telemetry = await readViewportTelemetry(page);
    expect(b2Telemetry.book).toBe('book2');
    expect(b2Telemetry.loadedChunks).toBeGreaterThanOrEqual(1);
    const b2Png = await captureCanvasPng(page);
    assertCanvasNonBlank(b2Png);
    assertCanvasChanged(initialBook1Png, b2Png, { minDiffRatio: 0.05 });

    // Hop 2: book2 -> book3
    await teleportViaInspector(page, {
      book: 'book3',
      mapId: 'book3:world',
      x: b3Coords!.x,
      y: b3Coords!.y,
      facing: b3Coords!.facing,
    });
    const b3Telemetry = await readViewportTelemetry(page);
    expect(b3Telemetry.book).toBe('book3');
    expect(b3Telemetry.loadedChunks).toBeGreaterThanOrEqual(1);
    const b3Png = await captureCanvasPng(page);
    assertCanvasNonBlank(b3Png);
    assertCanvasChanged(b2Png, b3Png, { minDiffRatio: 0.05 });

    // Hop 3: book3 -> book1 (exact initial pose)
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: initialPose.mapId,
      x: initialPose.poseX,
      y: initialPose.poseY,
      facing: initialPose.poseFacing,
    });
    await waitForAnimationFrames(page, 3);

    const returnedTelemetry = await readViewportTelemetry(page);
    expect(returnedTelemetry.book).toBe('book1');
    expect(returnedTelemetry.mapId).toBe(initialPose.mapId);
    expect(returnedTelemetry.poseX).toBe(initialPose.poseX);
    expect(returnedTelemetry.poseY).toBe(initialPose.poseY);
    expect(returnedTelemetry.poseFacing).toBe(initialPose.poseFacing);
    expect(returnedTelemetry.loadedChunks).toBeGreaterThanOrEqual(1);

    const returnedBook1Png = await captureCanvasPng(page);
    assertCanvasNonBlank(returnedBook1Png);

    // Book I return frame should closely match initial Book I frame (allowing subtle animated shimmer)
    const roundTripDiff = computeImageDiffRatio(initialBook1Png, returnedBook1Png, {
      channelThreshold: 14,
    });
    expect(
      roundTripDiff,
      `Expected round-trip Book I frame diff <= 0.12 (got ${roundTripDiff.toFixed(4)})`,
    ).toBeLessThanOrEqual(0.12);

    const contextLostCount = await page.evaluate(
      () => (window as unknown as Record<string, number>)['__ytContextLostCount'] ?? 0,
    );
    expect(contextLostCount).toBe(0);

    await assertAudioHealthy(page);
    errors.assertClean();
  });
});
