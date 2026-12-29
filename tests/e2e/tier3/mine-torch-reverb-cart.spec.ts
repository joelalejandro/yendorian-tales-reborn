import { expect, test } from '@playwright/test';
import type { Facing, GameSaveData } from '../../../src/engine/types';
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
import {
  assertAudioHealthy,
  assertCaveReverbEngaged,
  assertSfxTriggered,
  installWebAudioSpy,
  markAudioCheckpoint,
} from '../helpers/audio';
import { pressInteract, pressStep } from '../helpers/input';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  CENTER_VIEWPORT_CROP,
  captureCanvasPng,
  computeImageDiff,
  cropRgba,
  decodePng,
  measureCanvasLuminance,
  waitForAnimationFrames,
} from '../helpers/webgl';

const FACING_STEP_DELTAS: Readonly<Record<Facing, { readonly dx: number; readonly dy: number }>> = {
  0: { dx: 0, dy: -1 },
  1: { dx: 1, dy: 0 },
  2: { dx: 0, dy: 1 },
  3: { dx: -1, dy: 0 },
};

test.describe('Tier 3 — Book I Mine, Torch Flicker, Cave Reverb & Minecart Rails', () => {
  test('T3-05: Book I Mine engages dungeon cave reverb ConvolverNode and torch toggle increases luminance with dynamic flicker', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Locate a passable mine cell facing a nearby wall so torch falloff & flicker are clearly visible
    const wallFacingMatch = await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'wall');
    const corridorFallback = wallFacingMatch
      ? null
      : await findPassableCorridorInAssetMap(page, 'book1', 'book1:mine', 2);
    const minePose = wallFacingMatch
      ? { x: wallFacingMatch.standX, y: wallFacingMatch.standY, facing: wallFacingMatch.facing }
      : corridorFallback
        ? { x: corridorFallback.startX, y: corridorFallback.startY, facing: corridorFallback.facing }
        : null;
    expect(minePose, 'Expected a passable cell in book1:mine').not.toBeNull();

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: minePose!.x,
      y: minePose!.y,
      facing: minePose!.facing,
    });

    await setInspectorToggle(page, 'reverb', true);
    await setInspectorToggle(page, 'torch', false);

    const offTelemetry = await readViewportTelemetry(page);
    expect(offTelemetry.mapId).toBe('book1:mine');
    expect(offTelemetry.lightingProfile).toBe('mine');
    expect(offTelemetry.reverbEnabled).toBe(true);
    expect(offTelemetry.torchLit).toBe(false);

    await assertCaveReverbEngaged(page);

    const torchOffPng = await captureCanvasPng(page);
    const torchOffLum = measureCanvasLuminance(torchOffPng);
    assertCanvasNonBlank(torchOffPng, { minStdDev: 0.5, minNonBgRatio: 0.02 });

    // Light the torch via the HUD torch toggle button and verify aria-pressed + luminance jump
    const torchBtn = page.getByTestId('hud-torch-btn');
    await expect(torchBtn).toBeVisible();
    await torchBtn.click();
    await expect(torchBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-torch-lit', 'true');
    await waitForAnimationFrames(page, 3);

    const torchOnPng1 = await captureCanvasPng(page);
    const torchOnLum1 = assertCanvasNonBlank(torchOnPng1);
    expect(
      torchOnLum1.mean,
      `Expected torch-on luminance (${torchOnLum1.mean.toFixed(2)}) > torch-off (${torchOffLum.mean.toFixed(2)})`,
    ).toBeGreaterThan(torchOffLum.mean);
    assertCanvasChanged(torchOffPng, torchOnPng1, { minDiffRatio: 0.015 });

    // Sample a second frame ~280ms later with torch lit to observe dynamic flicker without blanking
    await page.waitForTimeout(280);
    await waitForAnimationFrames(page, 2);

    const torchOnPng2 = await captureCanvasPng(page);
    const torchOnLum2 = assertCanvasNonBlank(torchOnPng2);
    expect(torchOnLum2.mean).toBeGreaterThan(torchOffLum.mean);

    const flickerDiff = computeImageDiff(
      cropRgba(decodePng(torchOnPng1), CENTER_VIEWPORT_CROP),
      cropRgba(decodePng(torchOnPng2), CENTER_VIEWPORT_CROP),
      1,
    );
    expect(
      flickerDiff.diffPixels,
      `Expected subtle torch flicker pixel variation across 280ms (got diffPixels=${flickerDiff.diffPixels}, meanAbsDelta=${flickerDiff.meanAbsDelta.toFixed(4)})`,
    ).toBeGreaterThan(0);

    await assertAudioHealthy(page);
    errors.assertClean();
  });

  test('T3-06: minecart rails activate 2.0x speed multiplier, rail HUD overlay, smooth camera progression, and cave reverb SFX', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Dynamically locate a 4-cell intact rail corridor in Book I Mine (3 forward steps)
    const railCorridor =
      (await findPassableCorridorInAssetMap(page, 'book1', 'book1:mine', 4, {
        predicate: 'intactRail',
      })) ??
      (await findPassableCorridorInAssetMap(page, 'book1', 'book1:mine', 3, {
        predicate: 'intactRail',
      }));
    expect(
      railCorridor,
      'Expected an intact minecart rail corridor of length >= 3 in book1:mine',
    ).not.toBeNull();

    const stepCount = Math.min(3, railCorridor!.cells.length - 1);
    const delta = FACING_STEP_DELTAS[railCorridor!.facing];

    // Baseline walk on the same corridor with Mine Cart disabled (1.0x speed)
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: railCorridor!.startX,
      y: railCorridor!.startY,
      facing: railCorridor!.facing,
    });
    await setInspectorToggle(page, 'classicStep', false);
    await setInspectorToggle(page, 'reverb', true);
    await setInspectorToggle(page, 'torch', true);
    await setInspectorToggle(page, 'minecart', false);

    const walkTelemetry = await readViewportTelemetry(page);
    expect(walkTelemetry.onRail).toBe(false);
    expect(walkTelemetry.speedMult).toBeCloseTo(1.0, 1);

    await pressStep(page, 'forward', { settleMs: 220 });
    const afterWalkStep = await readViewportTelemetry(page);
    expect(afterWalkStep.poseX).toBe(railCorridor!.startX + delta.dx);
    expect(afterWalkStep.poseY).toBe(railCorridor!.startY + delta.dy);

    // Return to corridor start and engage Mine Cart rail-riding mode (2.0x speed)
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: railCorridor!.startX,
      y: railCorridor!.startY,
      facing: railCorridor!.facing,
    });
    await setInspectorToggle(page, 'minecart', true);

    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-on-rail', 'true');
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-speed-mult', '2.0');
    await expect(page.getByTestId('hud-rail-indicator')).toBeVisible();
    await assertCaveReverbEngaged(page);

    const sfxCp = await markAudioCheckpoint(page);
    let prevPng = await captureCanvasPng(page);
    assertCanvasNonBlank(prevPng);

    // Step along the rail corridor with faster 2.0x tween cadence (150ms / 2.0 = 75ms)
    for (let step = 1; step <= stepCount; step += 1) {
      await pressStep(page, 'forward', { settleMs: 130 });
      const pose = await readViewportTelemetry(page);
      expect(pose.onRail).toBe(true);
      expect(pose.speedMult).toBeCloseTo(2.0, 1);
      expect(pose.poseX).toBe(railCorridor!.startX + delta.dx * step);
      expect(pose.poseY).toBe(railCorridor!.startY + delta.dy * step);

      const nextPng = await captureCanvasPng(page);
      assertCanvasNonBlank(nextPng);
      assertCanvasChanged(prevPng, nextPng, { minDiffRatio: 0.015 });
      prevPng = nextPng;
    }

    await assertSfxTriggered(page, sfxCp, 1);
    await assertAudioHealthy(page);
    errors.assertClean();
  });

  test('T3-07: interacting with broken rail or ore/Nuore vein plays cave reverb SFX, rebuilds dirty chunk, and records world progress', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Dynamically locate a broken rail or ore/Nuore vein adjacent to a passable tile in book1:mine
    const brokenRailMatch = await findCellNeighborInAssetMap(
      page,
      'book1',
      'book1:mine',
      'brokenRail',
    );
    const veinMatch = brokenRailMatch
      ? null
      : await findCellNeighborInAssetMap(page, 'book1', 'book1:mine', 'vein');

    const targetMatch = brokenRailMatch ?? veinMatch;
    const interactionKind: 'rail' | 'vein' = brokenRailMatch ? 'rail' : 'vein';
    expect(
      targetMatch,
      'Expected at least one broken rail or ore/Nuore vein adjacent to a passable cell in book1:mine',
    ).not.toBeNull();

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: targetMatch!.standX,
      y: targetMatch!.standY,
      facing: targetMatch!.facing,
    });

    await setInspectorToggle(page, 'reverb', true);
    await setInspectorToggle(page, 'torch', true);
    await setInspectorToggle(page, 'miningTools', true);

    await assertCaveReverbEngaged(page);
    const beforePng = await captureCanvasPng(page);
    assertCanvasNonBlank(beforePng);

    // Press Space to repair the broken rail or mine the vein
    const interactCp = await markAudioCheckpoint(page);
    await pressInteract(page, 'Space', 220);

    await assertSfxTriggered(page, interactCp, 1);
    await expect(page.getByTestId('hud-status-log')).not.toHaveText('');

    const afterPng = await captureCanvasPng(page);
    assertCanvasNonBlank(afterPng);
    assertCanvasChanged(beforePng, afterPng, { minDiffRatio: 0.01 });

    // Confirm Save JSON reflects the recorded repairedRailKeys or depletedVeinKeys mutation
    await openDevInspector(page);
    const saveJsonText = await page.getByTestId('inspector-save-json').inputValue();
    await closeDevInspector(page);

    const parsedSave = JSON.parse(saveJsonText) as GameSaveData;
    expect(parsedSave.schemaVersion).toBe(1);
    if (interactionKind === 'rail') {
      expect(parsedSave.world.repairedRailKeys.length).toBeGreaterThanOrEqual(1);
    } else {
      expect(parsedSave.world.depletedVeinKeys.length).toBeGreaterThanOrEqual(1);
    }

    await assertAudioHealthy(page);
    errors.assertClean();
  });
});
