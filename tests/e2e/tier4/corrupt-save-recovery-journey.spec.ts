import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  readViewportTelemetry,
  teleportViaInspector,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import { installWebAudioSpy } from '../helpers/audio';
import {
  createCorruptSavePayloads,
  inspectIndexedDBCounts,
  uploadJsonFile,
} from '../helpers/storage';
import { assertCanvasNonBlank, captureCanvasPng, waitForAnimationFrames } from '../helpers/webgl';

test.describe('Tier 4 — T4-08: Corrupt Save Recovery & Rolling Autosave Fallback', () => {
  test('T4-08: Healthy manual save + transition autosave -> reject 4 invalid JSON imports cleanly -> delete manual save -> reload & recover from autosave', async ({
    page,
  }) => {
    test.setTimeout(60_000);

    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    // 1. Launch Book I and trigger a map transition to generate a rolling transition autosave
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const townCorridor = await findPassableCorridorInAssetMap(page, 'book1', 'book1:town', 2);
    expect(townCorridor).not.toBeNull();
    if (!townCorridor) {
      throw new Error('Expected a passable cell in book1:town');
    }

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:town',
      x: townCorridor.startX,
      y: townCorridor.startY,
      facing: townCorridor.facing,
    });

    // 2. Open Saves dialog, create healthy manual "Anchor Slot", and confirm rolling autosave exists
    await page.getByTestId('hud-saves-btn').click();
    const saveDialog = page.getByTestId('save-dialog');
    await expect(saveDialog).toBeVisible();

    await page.getByTestId('save-name-input').fill('Anchor Slot');
    await page.getByTestId('save-create-btn').click();

    const anchorRow = page
      .getByTestId('save-slot-item')
      .filter({ hasText: 'Anchor Slot' })
      .first();
    await expect(anchorRow).toBeVisible();

    const autosaveItems = page.getByTestId('autosave-slot-item');
    await expect
      .poll(async () => autosaveItems.count(), {
        timeout: 5_000,
        message: 'Expected at least 1 rolling transition autosave slot',
      })
      .toBeGreaterThanOrEqual(1);

    const initialManualCount = await page.getByTestId('save-slot-item').count();
    const initialAutosaveCount = await autosaveItems.count();
    const dbCountsBeforeCorrupt = await inspectIndexedDBCounts(page);
    expect(Object.keys(dbCountsBeforeCorrupt).length).toBeGreaterThanOrEqual(1);

    // 3. Reject 4 distinct corrupt JSON imports cleanly without mutating healthy storage
    const corrupt = createCorruptSavePayloads();
    const invalidPayloads: ReadonlyArray<{ readonly label: string; readonly payload: string }> = [
      { label: 'malformed-syntax.json', payload: corrupt.malformedSyntax },
      { label: 'unsupported-version.json', payload: corrupt.unsupportedVersion },
      { label: 'missing-required-fields.json', payload: corrupt.missingRequiredFields },
      { label: 'out-of-range-facing.json', payload: corrupt.outOfRangeFacing },
    ];

    const saveImportInput = page.getByTestId('save-import-input');
    const saveErrorAlert = page.getByTestId('save-error');

    for (const badCase of invalidPayloads) {
      await uploadJsonFile(page, saveImportInput, badCase.payload, badCase.label);
      await expect(
        saveErrorAlert,
        `Expected accessible role="alert" error banner for ${badCase.label}`,
      ).toBeVisible({ timeout: 5_000 });
      await expect(saveErrorAlert).toHaveAttribute('role', 'alert');
      await expect(saveErrorAlert).not.toHaveText('');

      // Assert zero uncaught page errors and intact Anchor Slot + autosaves after each rejection
      expect(errors.pageErrors).toEqual([]);
      await expect(anchorRow).toBeVisible();
      expect(await page.getByTestId('save-slot-item').count()).toBe(initialManualCount);
      expect(await autosaveItems.count()).toBe(initialAutosaveCount);
    }

    // 4. Delete manual "Anchor Slot" while preserving the rolling autosave
    await anchorRow.getByTestId('save-delete-btn').click();
    await expect(
      page.getByTestId('save-slot-item').filter({ hasText: 'Anchor Slot' }),
    ).toHaveCount(0);
    expect(await autosaveItems.count()).toBe(initialAutosaveCount);

    await page.getByTestId('save-dialog-close').click();
    await expect(saveDialog).toBeHidden();

    // 5. Reload browser completely and recover seamlessly from the rolling autosave
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await expect(page.getByTestId('tome-continue')).toBeEnabled();

    await page.getByTestId('open-saves-btn').click();
    await expect(saveDialog).toBeVisible();
    await expect(page.getByTestId('save-slot-item')).toHaveCount(0);
    await expect(page.getByTestId('save-empty-state')).toBeVisible();

    const survivedAutosave = page.getByTestId('autosave-slot-item').first();
    await expect(survivedAutosave).toBeVisible();
    await survivedAutosave.getByTestId('save-load-btn').click();

    await waitForWorldReady(page);
    await waitForAnimationFrames(page, 2);

    const recoveredTel = await readViewportTelemetry(page);
    expect(recoveredTel.book).toBe('book1');
    expect(['book1:world', 'book1:town', 'book1:mine']).toContain(recoveredTel.mapId);
    expect(Number.isInteger(recoveredTel.poseX)).toBe(true);
    expect(Number.isInteger(recoveredTel.poseY)).toBe(true);

    const recoveredPng = await captureCanvasPng(page);
    assertCanvasNonBlank(recoveredPng);
    errors.assertClean();
  });
});
