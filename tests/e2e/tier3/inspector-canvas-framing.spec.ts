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
  setInspectorLighting,
  setInspectorToggle,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import {
  assertAudioHealthy,
  assertCrossfadeOrTrackSwitch,
  assertSfxTriggered,
  installWebAudioSpy,
  markAudioCheckpoint,
} from '../helpers/audio';
import { pressTurn } from '../helpers/input';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  computeImageDiffRatio,
  FULL_CANVAS_CROP,
  waitForAnimationFrames,
  type CropRegion,
} from '../helpers/webgl';

/** Left-center viewport region guaranteed unobstructed even while DevInspector drawer is open on the right. */
const DRAWER_SAFE_CROP: CropRegion = {
  xRatio: 0.12,
  yRatio: 0.22,
  wRatio: 0.44,
  hRatio: 0.52,
};

test.describe('Tier 3 — DevInspector Live Canvas Framing, Teleport & Asset/Audio Auditioner', () => {
  test('T3-11: DevInspector live toggles (lighting, torch, CRT, Classic 4:3) update WebGL2 pixels and canvas framing without freezing', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await assertViewportAspectRatio(page, 'widescreen');
    const baselinePng = await captureCanvasPng(page);
    assertCanvasNonBlank(baselinePng, { region: DRAWER_SAFE_CROP });

    await openDevInspector(page);

    // 1. Toggle lighting profile from outdoor -> mine (torch off)
    await setInspectorToggle(page, 'torch', false);
    await setInspectorLighting(page, 'mine');
    await waitForAnimationFrames(page, 2);
    const minePng = await captureCanvasPng(page);
    assertCanvasNonBlank(minePng, { region: DRAWER_SAFE_CROP, minStdDev: 0.5, minNonBgRatio: 0.02 });
    assertCanvasChanged(baselinePng, minePng, { region: DRAWER_SAFE_CROP, minDiffRatio: 0.02 });

    // 2. Toggle torch ON while in mine lighting
    await setInspectorToggle(page, 'torch', true);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-torch-lit', 'true');
    await waitForAnimationFrames(page, 2);
    const torchPng = await captureCanvasPng(page);
    assertCanvasNonBlank(torchPng, { region: DRAWER_SAFE_CROP });
    assertCanvasChanged(minePng, torchPng, { region: DRAWER_SAFE_CROP, minDiffRatio: 0.01 });

    // 3. Toggle CRT scanline pass ON
    await setInspectorToggle(page, 'crt', true);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-crt', 'true');
    await waitForAnimationFrames(page, 2);
    const crtPng = await captureCanvasPng(page);
    assertCanvasNonBlank(crtPng, { region: DRAWER_SAFE_CROP });
    assertCanvasChanged(torchPng, crtPng, { region: DRAWER_SAFE_CROP, minDiffRatio: 0.01 });

    // 4. Toggle Classic 4:3 framing via DevInspector
    await setInspectorToggle(page, 'viewport', true);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute(
      'data-viewport-mode',
      'classic43',
    );
    await waitForAnimationFrames(page, 2);
    await assertViewportAspectRatio(page, 'classic43');
    const classic43Png = await captureCanvasPng(page);
    assertCanvasNonBlank(classic43Png, { region: DRAWER_SAFE_CROP });
    assertCanvasChanged(crtPng, classic43Png, { region: FULL_CANVAS_CROP, minDiffRatio: 0.02 });

    // Confirm WebGL2 render loop remains responsive after closing DevInspector
    await closeDevInspector(page);
    const beforeTurnPng = await captureCanvasPng(page);
    await pressTurn(page, 'right');
    const afterTurnPng = await captureCanvasPng(page);
    assertCanvasChanged(beforeTurnPng, afterTurnPng, { minDiffRatio: 0.02 });

    errors.assertClean();
  });

  test('T3-12: DevInspector cross-book teleport updates HUD pose, cell flags (kind/passable/hex rawFlags), and live 3D chunks', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const b1Spot = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 2);
    const b2Spot = await findPassableCorridorInAssetMap(page, 'book2', 'book2:world', 2);
    const b3Spot = await findPassableCorridorInAssetMap(page, 'book3', 'book3:world', 2);

    const b1Fallback = b1Spot
      ? null
      : await findCellNeighborInAssetMap(page, 'book1', 'book1:world', 'passable');
    const b2Fallback = b2Spot
      ? null
      : await findCellNeighborInAssetMap(page, 'book2', 'book2:world', 'passable');
    const b3Fallback = b3Spot
      ? null
      : await findCellNeighborInAssetMap(page, 'book3', 'book3:world', 'passable');

    const hops = [
      {
        book: 'book1' as const,
        mapId: 'book1:world',
        x: b1Spot?.startX ?? b1Fallback?.standX ?? -1,
        y: b1Spot?.startY ?? b1Fallback?.standY ?? -1,
        facing: b1Spot?.facing ?? b1Fallback?.facing ?? 0,
      },
      {
        book: 'book2' as const,
        mapId: 'book2:world',
        x: b2Spot?.startX ?? b2Fallback?.standX ?? -1,
        y: b2Spot?.startY ?? b2Fallback?.standY ?? -1,
        facing: b2Spot?.facing ?? b2Fallback?.facing ?? 0,
      },
      {
        book: 'book3' as const,
        mapId: 'book3:world',
        x: b3Spot?.startX ?? b3Fallback?.standX ?? -1,
        y: b3Spot?.startY ?? b3Fallback?.standY ?? -1,
        facing: b3Spot?.facing ?? b3Fallback?.facing ?? 0,
      },
    ];

    for (const hop of hops) {
      expect(hop.x, `Expected valid passable X coordinate in ${hop.mapId}`).toBeGreaterThanOrEqual(0);
      expect(hop.y, `Expected valid passable Y coordinate in ${hop.mapId}`).toBeGreaterThanOrEqual(0);
    }

    await openDevInspector(page);
    let previousPng: Buffer | null = null;

    for (const hop of hops) {
      await teleportViaInspector(page, {
        book: hop.book,
        mapId: hop.mapId,
        x: hop.x,
        y: hop.y,
        facing: hop.facing,
        keepOpen: true,
      });

      const telemetry = await readViewportTelemetry(page);
      expect(telemetry.book).toBe(hop.book);
      expect(telemetry.mapId).toBe(hop.mapId);
      expect(telemetry.poseX).toBe(hop.x);
      expect(telemetry.poseY).toBe(hop.y);
      expect(telemetry.loadedChunks).toBeGreaterThanOrEqual(1);

      const cellFlags = page.getByTestId('inspector-cell-flags');
      await expect(cellFlags).toBeVisible();
      const cellKind = await cellFlags.getAttribute('data-cell-kind');
      const cellPassable = await cellFlags.getAttribute('data-cell-passable');
      const cellRawFlags = await cellFlags.getAttribute('data-cell-raw-flags');

      expect(cellKind, `Expected non-empty data-cell-kind in ${hop.mapId}`).toBeTruthy();
      expect(cellPassable).toBe('true');
      expect(
        cellRawFlags ?? '',
        `Expected hex/numeric data-cell-raw-flags in ${hop.mapId}, got "${cellRawFlags}"`,
      ).toMatch(/^(0x)?[0-9a-f]+$/i);

      const framePng = await captureCanvasPng(page);
      assertCanvasNonBlank(framePng, { region: DRAWER_SAFE_CROP });
      if (previousPng) {
        assertCanvasChanged(previousPng, framePng, {
          region: DRAWER_SAFE_CROP,
          minDiffRatio: 0.05,
        });
      }
      previousPng = framePng;
    }

    await closeDevInspector(page);
    errors.assertClean();
  });

  test('T3-13: DevInspector VGA texture & 10-frame monster preview and .CMF/.VOC auditioner operate cleanly alongside live WebGL2 canvas', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book2');

    const bgBeforePng = await captureCanvasPng(page);
    assertCanvasNonBlank(bgBeforePng);

    await openDevInspector(page);

    // 1. VGA Texture Atlas Preview
    const atlasSelect = page.getByTestId('inspector-atlas-select');
    await expect(atlasSelect).toBeVisible();
    const atlasCount = await atlasSelect.locator('option').count();
    expect(atlasCount).toBeGreaterThanOrEqual(1);

    const texturePreview = page.getByTestId('inspector-texture-preview');
    await expect(texturePreview).toBeVisible();
    const texPreviewPng = await texturePreview.screenshot({ type: 'png', animations: 'allow' });
    assertCanvasNonBlank(texPreviewPng, {
      region: FULL_CANVAS_CROP,
      minStdDev: 1.0,
      minNonBgRatio: 0.02,
    });

    // 2. 10-Frame Monster Preview (idle -> attack -> pain)
    await expect(page.getByTestId('inspector-monster-preview')).toBeVisible();
    const monsterCanvas = page.getByTestId('inspector-monster-canvas');
    await expect(monsterCanvas).toBeVisible();

    const idleMode = await monsterCanvas.getAttribute('data-idle-mode');
    expect(['static', 'pingPong', 'loop']).toContain(idleMode);

    await page.getByTestId('inspector-anim-idle').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'idle');
    await waitForAnimationFrames(page, 2);
    const idleFrameIdx = Number.parseInt(
      (await monsterCanvas.getAttribute('data-frame-index')) ?? '-1',
      10,
    );
    expect(idleFrameIdx).toBeGreaterThanOrEqual(0);
    expect(idleFrameIdx).toBeLessThanOrEqual(5);
    const idlePng = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });
    assertCanvasNonBlank(idlePng, {
      region: FULL_CANVAS_CROP,
      minStdDev: 1.0,
      minNonBgRatio: 0.02,
    });

    await page.getByTestId('inspector-anim-attack').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'attack');
    await waitForAnimationFrames(page, 2);
    const attackFrameIdx = Number.parseInt(
      (await monsterCanvas.getAttribute('data-frame-index')) ?? '-1',
      10,
    );
    expect(attackFrameIdx).toBeGreaterThanOrEqual(6);
    expect(attackFrameIdx).toBeLessThanOrEqual(8);
    const attackPng = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });
    assertCanvasNonBlank(attackPng, {
      region: FULL_CANVAS_CROP,
      minStdDev: 1.0,
      minNonBgRatio: 0.02,
    });

    await page.getByTestId('inspector-anim-pain').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'pain');
    await waitForAnimationFrames(page, 2);
    const painFrameIdx = Number.parseInt(
      (await monsterCanvas.getAttribute('data-frame-index')) ?? '-1',
      10,
    );
    expect(painFrameIdx).toBe(9);
    const painPng = await monsterCanvas.screenshot({ type: 'png', animations: 'allow' });
    assertCanvasNonBlank(painPng, {
      region: FULL_CANVAS_CROP,
      minStdDev: 1.0,
      minNonBgRatio: 0.02,
    });

    const idleVsAttackDiff = computeImageDiffRatio(idlePng, attackPng, {
      region: FULL_CANVAS_CROP,
      channelThreshold: 8,
    });
    const idleVsPainDiff = computeImageDiffRatio(idlePng, painPng, {
      region: FULL_CANVAS_CROP,
      channelThreshold: 8,
    });
    expect(
      Math.max(idleVsAttackDiff, idleVsPainDiff),
      `Expected monster preview pixels to change across idle/attack/pain (attackDiff=${idleVsAttackDiff.toFixed(4)}, painDiff=${idleVsPainDiff.toFixed(4)})`,
    ).toBeGreaterThan(0.005);

    // 3. .CMF OPL2 Music & .VOC -> .WAV SFX Auditioner
    await expect(page.getByTestId('inspector-audio')).toBeVisible();
    const cmfSelect = page.getByTestId('inspector-cmf-select');
    expect(await cmfSelect.locator('option').count()).toBeGreaterThanOrEqual(1);

    const cmfCp = await markAudioCheckpoint(page);
    await page.getByTestId('inspector-cmf-play').click();
    await assertCrossfadeOrTrackSwitch(page, cmfCp);
    await expect(page.getByTestId('inspector-audio-status')).not.toHaveText('');
    await page.getByTestId('inspector-cmf-stop').click();

    const sfxSelect = page.getByTestId('inspector-sfx-select');
    expect(await sfxSelect.locator('option').count()).toBeGreaterThanOrEqual(1);
    await page.getByTestId('inspector-sfx-distance').fill('2');
    await page.getByTestId('inspector-sfx-pan').fill('0.25');

    const sfxCp = await markAudioCheckpoint(page);
    await page.getByTestId('inspector-sfx-play').click();
    await assertSfxTriggered(page, sfxCp, 1);

    // Confirm background WebGL2 canvas remains intact after closing DevInspector
    await closeDevInspector(page);
    const bgAfterPng = await captureCanvasPng(page);
    assertCanvasNonBlank(bgAfterPng);

    await assertAudioHealthy(page);
    errors.assertClean();
  });
});
