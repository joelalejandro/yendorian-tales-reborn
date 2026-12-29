import { expect, test } from '@playwright/test';
import {
  assertViewportAspectRatio,
  attachErrorCollectors,
  closeSettingsDialog,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  openSettingsDialog,
  readHudPose,
  readViewportTelemetry,
  returnToTomeLauncher,
  teleportViaInspector,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import { installWebAudioSpy } from '../helpers/audio';
import { pressStep, pressTurn } from '../helpers/input';
import {
  assertCanvasChanged,
  assertCanvasNonBlank,
  captureCanvasPng,
  measureScanlineContrast,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 4 — T4-04: Retro 1990s Session', () => {
  test('T4-04: Classic 4:3 + Classic HUD + CRT Scanlines + Classic 90s Step 0ms + Classic difficulty across Book I & Ch.2 + reload', async ({
    page,
  }) => {
    test.setTimeout(60_000);

    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    // 1. Configure full 1990s retro profile in Settings dialog on TomeLauncher
    await gotoApp(page);
    await waitForTomeReady(page);

    await openSettingsDialog(page);
    await page.getByTestId('setting-viewport-mode').selectOption('classic43');
    await page.getByTestId('setting-hud-mode').selectOption('classic');
    await page.getByTestId('setting-crt').setChecked(true);
    await page.getByTestId('setting-classic-step').setChecked(true);
    await page.getByTestId('setting-difficulty').selectOption('classic');
    await closeSettingsDialog(page);

    // 2. Launch Book I -> verify 4:3 framing, Classic HUD, CRT overlay & instant 0ms step
    await launchBookFromTome(page, 'book1');
    const b1Tel = await readViewportTelemetry(page);
    expect(b1Tel.viewportMode).toBe('classic43');
    expect(b1Tel.hudMode).toBe('classic');
    expect(b1Tel.crt).toBe(true);
    expect(b1Tel.classicStep).toBe(true);

    await assertViewportAspectRatio(page, 'classic43', 0.08);

    const b1Corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 3);
    expect(b1Corridor).not.toBeNull();
    if (!b1Corridor) {
      throw new Error('Expected a passable corridor in book1:world');
    }

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: b1Corridor.startX,
      y: b1Corridor.startY,
      facing: b1Corridor.facing,
    });

    const b1StartPng = await captureCanvasPng(page);
    assertCanvasNonBlank(b1StartPng);
    const crtStats = measureScanlineContrast(b1StartPng);
    expect(crtStats.rowPairDeltaMean).toBeGreaterThan(0);

    // Instant 0ms step & turn with zero extra tween wait
    await pressStep(page, 'forward', { settleMs: 0 });
    const b1AfterStep = await readHudPose(page);
    const secondB1 = b1Corridor.cells[1];
    expect(secondB1).toBeDefined();
    if (secondB1) {
      expect(b1AfterStep.x).toBe(secondB1.x);
      expect(b1AfterStep.y).toBe(secondB1.y);
    }
    const b1StepPng = await captureCanvasPng(page);
    assertCanvasChanged(b1StartPng, b1StepPng, { minDiffRatio: 0.02 });

    await pressTurn(page, 'right', { settleMs: 0 });
    const b1AfterTurn = await readHudPose(page);
    expect(b1AfterTurn.facingIndex).toBe((b1Corridor.facing + 1) % 4);
    const b1TurnPng = await captureCanvasPng(page);
    assertCanvasChanged(b1StepPng, b1TurnPng, { minDiffRatio: 0.02 });

    // 3. Switch to Chapter 2 -> verify all retro settings persist seamlessly across books
    await returnToTomeLauncher(page);
    await launchBookFromTome(page, 'book2');

    const b2Tel = await readViewportTelemetry(page);
    expect(b2Tel.book).toBe('book2');
    expect(b2Tel.viewportMode).toBe('classic43');
    expect(b2Tel.hudMode).toBe('classic');
    expect(b2Tel.crt).toBe(true);
    expect(b2Tel.classicStep).toBe(true);
    await assertViewportAspectRatio(page, 'classic43', 0.08);

    const b2Corridor = await findPassableCorridorInAssetMap(page, 'book2', 'book2:world', 2);
    expect(b2Corridor).not.toBeNull();
    if (!b2Corridor) {
      throw new Error('Expected a passable corridor in book2:world');
    }
    await teleportViaInspector(page, {
      book: 'book2',
      mapId: 'book2:world',
      x: b2Corridor.startX,
      y: b2Corridor.startY,
      facing: b2Corridor.facing,
    });

    const b2BeforePng = await captureCanvasPng(page);
    assertCanvasNonBlank(b2BeforePng);
    await pressStep(page, 'forward', { settleMs: 0 });
    const b2AfterPng = await captureCanvasPng(page);
    assertCanvasChanged(b2BeforePng, b2AfterPng, { minDiffRatio: 0.02 });

    // 4. Save slot, reload browser, and confirm retro session restores completely
    const preReloadPose = await readHudPose(page);
    await page.getByTestId('hud-saves-btn').click();
    await expect(page.getByTestId('save-dialog')).toBeVisible();
    await page.getByTestId('save-name-input').fill('Retro 1994 Session');
    await page.getByTestId('save-create-btn').click();
    await expect(
      page.getByTestId('save-slot-item').filter({ hasText: 'Retro 1994 Session' }).first(),
    ).toBeVisible();
    await page.getByTestId('save-dialog-close').click();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);

    // Verify persisted Settings UI values right after reload
    await openSettingsDialog(page);
    await expect(page.getByTestId('setting-viewport-mode')).toHaveValue('classic43');
    await expect(page.getByTestId('setting-hud-mode')).toHaveValue('classic');
    await expect(page.getByTestId('setting-crt')).toBeChecked();
    await expect(page.getByTestId('setting-classic-step')).toBeChecked();
    await expect(page.getByTestId('setting-difficulty')).toHaveValue('classic');
    await closeSettingsDialog(page);

    // Load saved retro slot and confirm world telemetry & 4:3 framing
    await page.getByTestId('open-saves-btn').click();
    const savedRow = page
      .getByTestId('save-slot-item')
      .filter({ hasText: 'Retro 1994 Session' })
      .first();
    await expect(savedRow).toBeVisible();
    await savedRow.getByTestId('save-load-btn').click();

    await waitForWorldReady(page);
    await waitForAnimationFrames(page, 2);

    const restoredTel = await readViewportTelemetry(page);
    expect(restoredTel.book).toBe('book2');
    expect(restoredTel.poseX).toBe(preReloadPose.x);
    expect(restoredTel.poseY).toBe(preReloadPose.y);
    expect(restoredTel.viewportMode).toBe('classic43');
    expect(restoredTel.hudMode).toBe('classic');
    expect(restoredTel.crt).toBe(true);
    expect(restoredTel.classicStep).toBe(true);

    await assertViewportAspectRatio(page, 'classic43', 0.08);
    const restoredPng = await captureCanvasPng(page);
    assertCanvasNonBlank(restoredPng);
    errors.assertClean();
  });
});
