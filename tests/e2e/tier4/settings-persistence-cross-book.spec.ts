import { expect, test } from '@playwright/test';
import {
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
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 4 — T4-09: Settings Persistence Across Books, Reload & Reduced Motion', () => {
  test('T4-09: Customize audio/subtitles/headBob/combatSpeed -> traverse Book I -> Ch.2 -> Tyrants -> reload -> verify prefers-reduced-motion', async ({
    page,
  }) => {
    test.setTimeout(60_000);

    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    // 1. Customize Settings on TomeLauncher
    await gotoApp(page);
    await waitForTomeReady(page);

    await openSettingsDialog(page);
    await page.getByTestId('setting-music-volume').fill('0.45');
    await page.getByTestId('setting-music-volume').dispatchEvent('change');
    await page.getByTestId('setting-sfx-volume').fill('0.55');
    await page.getByTestId('setting-sfx-volume').dispatchEvent('change');
    await page.getByTestId('setting-reverb').setChecked(false);
    await page.getByTestId('setting-subtitles').setChecked(false);
    await page.getByTestId('setting-head-bob').setChecked(false);
    await page.getByTestId('setting-combat-speed').selectOption('2x');
    await closeSettingsDialog(page);

    // 2. Traverse Book I -> Chapter 2 -> Tyrants verifying settings hold at every book
    for (const book of ['book1', 'book2', 'book3'] as const) {
      await launchBookFromTome(page, book);

      const tel = await readViewportTelemetry(page);
      expect(tel.book).toBe(book);
      expect(tel.reverbEnabled).toBe(false);
      expect(tel.headBob).toBe(false);

      const bookPng = await captureCanvasPng(page);
      assertCanvasNonBlank(bookPng);

      await openSettingsDialog(page);
      expect(Number(await page.getByTestId('setting-music-volume').inputValue())).toBeCloseTo(
        0.45,
        2,
      );
      expect(Number(await page.getByTestId('setting-sfx-volume').inputValue())).toBeCloseTo(
        0.55,
        2,
      );
      await expect(page.getByTestId('setting-reverb')).not.toBeChecked();
      await expect(page.getByTestId('setting-subtitles')).not.toBeChecked();
      await expect(page.getByTestId('setting-head-bob')).not.toBeChecked();
      await expect(page.getByTestId('setting-combat-speed')).toHaveValue('2x');
      await closeSettingsDialog(page);

      await returnToTomeLauncher(page);
    }

    // 3. Reload browser completely and confirm every customized setting persisted
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);

    await openSettingsDialog(page);
    expect(Number(await page.getByTestId('setting-music-volume').inputValue())).toBeCloseTo(
      0.45,
      2,
    );
    expect(Number(await page.getByTestId('setting-sfx-volume').inputValue())).toBeCloseTo(
      0.55,
      2,
    );
    await expect(page.getByTestId('setting-reverb')).not.toBeChecked();
    await expect(page.getByTestId('setting-subtitles')).not.toBeChecked();
    await expect(page.getByTestId('setting-head-bob')).not.toBeChecked();
    await expect(page.getByTestId('setting-combat-speed')).toHaveValue('2x');
    await closeSettingsDialog(page);

    // 4. Verify subtitles=false hides subtitles during a cutscene
    await page.getByTestId('cutscene-book3').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'cutscene', {
      timeout: 10_000,
    });
    await expect(page.getByTestId('cutscene-subtitle')).toBeHidden();
    await page.getByTestId('cutscene-skip-btn').click();
    await waitForWorldReady(page);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book3');
    await expect(page.getByTestId('cutscene-player')).toBeHidden();

    // Return to Tome, re-enable headBob=true, then verify prefers-reduced-motion: reduce overrides it
    await returnToTomeLauncher(page);
    await openSettingsDialog(page);
    await page.getByTestId('setting-head-bob').setChecked(true);
    await closeSettingsDialog(page);

    // 5. Emulate prefers-reduced-motion: reduce and verify head-bob is suppressed while 3D nav works
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await launchBookFromTome(page, 'book1');
    await waitForWorldReady(page);
    await waitForAnimationFrames(page, 2);

    const reducedTel = await readViewportTelemetry(page);
    expect(reducedTel.headBob).toBe(false);

    const corridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:world', 3);
    expect(corridor).not.toBeNull();
    if (!corridor) {
      throw new Error('Expected a passable corridor in book1:world');
    }

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:world',
      x: corridor.startX,
      y: corridor.startY,
      facing: corridor.facing,
    });

    const beforeMovePng = await captureCanvasPng(page);
    assertCanvasNonBlank(beforeMovePng);

    await pressStep(page, 'forward');
    const afterStepPose = await readHudPose(page);
    const secondCell = corridor.cells[1];
    expect(secondCell).toBeDefined();
    if (secondCell) {
      expect(afterStepPose.x).toBe(secondCell.x);
      expect(afterStepPose.y).toBe(secondCell.y);
    }
    const afterStepPng = await captureCanvasPng(page);
    assertCanvasChanged(beforeMovePng, afterStepPng, { minDiffRatio: 0.02 });

    await pressTurn(page, 'right');
    const afterTurnPng = await captureCanvasPng(page);
    assertCanvasChanged(afterStepPng, afterTurnPng, { minDiffRatio: 0.02 });

    // Confirm headBob stays false under reduced motion even after movement
    const finalTel = await readViewportTelemetry(page);
    expect(finalTel.headBob).toBe(false);
    errors.assertClean();
  });
});
