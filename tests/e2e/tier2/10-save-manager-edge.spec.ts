import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  closeDevInspector,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  readHudPose,
  returnToTomeLauncher,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import {
  clearBrowserStorage,
  createCorruptSavePayloads,
  inspectIndexedDBCounts,
  uploadJsonFile,
} from '../helpers/storage';
import { waitForAnimationFrames } from '../helpers/webgl';

async function openSavesDialog(page: import('@playwright/test').Page): Promise<void> {
  const dialog = page.getByTestId('save-dialog');
  if (await dialog.isVisible()) {
    return;
  }
  const tomeBtn = page.getByTestId('open-saves-btn');
  if (await tomeBtn.isVisible()) {
    await tomeBtn.click();
  } else {
    await page.getByTestId('hud-saves-btn').click();
  }
  await expect(dialog).toBeVisible({ timeout: 5_000 });
}

async function closeSavesDialog(page: import('@playwright/test').Page): Promise<void> {
  const dialog = page.getByTestId('save-dialog');
  if (!(await dialog.isVisible())) {
    return;
  }
  await page.getByTestId('save-dialog-close').click();
  await expect(dialog).toBeHidden({ timeout: 5_000 });
}

async function createManualSave(page: import('@playwright/test').Page, name: string): Promise<void> {
  await openSavesDialog(page);
  await page.getByTestId('save-name-input').fill(name);
  await page.getByTestId('save-create-btn').click();
  await expect(
    page.getByTestId('save-slot-item').filter({ hasText: name }),
  ).toHaveCount(1, { timeout: 5_000 });
}

test.describe('Tier 2 — A10: SaveManager & PartyChronicle Edge Cases', () => {
  test('T2-10-01: Fresh browser profile shows explicit empty save state and disabled Continue button', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);

    await expect(page.getByTestId('tome-continue')).toBeDisabled();

    await openSavesDialog(page);
    const emptyState = page.getByTestId('save-empty-state');
    await expect(emptyState).toBeVisible();
    await expect(emptyState).not.toBeEmpty();
    await expect(page.getByTestId('save-slot-item')).toHaveCount(0);
    await expect(page.getByTestId('autosave-slot-item')).toHaveCount(0);
    await closeSavesDialog(page);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-10-02: Importing malformed JSON (INVALID_JSON) shows role="alert" error and preserves IndexedDB', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await createManualSave(page, 'Baseline Slot');
    const countsBefore = await inspectIndexedDBCounts(page);

    const corrupt = createCorruptSavePayloads();
    await uploadJsonFile(page, page.getByTestId('save-import-input'), corrupt.malformedSyntax, 'bad.json');

    const errorAlert = page.getByTestId('save-error');
    await expect(errorAlert).toBeVisible({ timeout: 5_000 });
    await expect(errorAlert).toHaveAttribute('role', 'alert');
    await expect(errorAlert).not.toBeEmpty();

    await expect(page.getByTestId('save-slot-item').filter({ hasText: 'Baseline Slot' })).toHaveCount(
      1,
    );
    const countsAfter = await inspectIndexedDBCounts(page);
    expect(countsAfter).toEqual(countsBefore);

    await closeSavesDialog(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T2-10-03: Importing wrong schema JSON (INVALID_SCHEMA) rejects cleanly without overwriting state', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const poseBefore = await readHudPose(page);
    await createManualSave(page, 'Schema Guard');

    const corrupt = createCorruptSavePayloads();
    await uploadJsonFile(page, page.getByTestId('save-import-input'), corrupt.invalidSchema, 'array.json');

    const errorAlert = page.getByTestId('save-error');
    await expect(errorAlert).toBeVisible({ timeout: 5_000 });
    await expect(errorAlert).toHaveAttribute('role', 'alert');

    await closeSavesDialog(page);
    const poseAfter = await readHudPose(page);
    expect(poseAfter.book).toBe(poseBefore.book);
    expect(poseAfter.x).toBe(poseBefore.x);
    expect(poseAfter.y).toBe(poseBefore.y);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-10-04: Importing unsupported schemaVersion 999 (UNSUPPORTED_VERSION) rejects and keeps IndexedDB intact', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await createManualSave(page, 'Version Guard');
    const countsBefore = await inspectIndexedDBCounts(page);

    const corrupt = createCorruptSavePayloads();
    await uploadJsonFile(
      page,
      page.getByTestId('save-import-input'),
      corrupt.unsupportedVersion,
      'future-version.json',
    );

    const errorAlert = page.getByTestId('save-error');
    await expect(errorAlert).toBeVisible({ timeout: 5_000 });
    await expect(errorAlert).toHaveAttribute('role', 'alert');
    await expect(errorAlert).toContainText(/version|unsupported|schema/i);

    const countsAfter = await inspectIndexedDBCounts(page);
    expect(countsAfter).toEqual(countsBefore);

    await closeSavesDialog(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T2-10-05: Importing save stripped of required fields (MISSING_FIELD) rejects and preserves slots', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await createManualSave(page, 'Field Guard');
    const countsBefore = await inspectIndexedDBCounts(page);

    const corrupt = createCorruptSavePayloads();
    await uploadJsonFile(
      page,
      page.getByTestId('save-import-input'),
      corrupt.missingRequiredFields,
      'missing-fields.json',
    );

    const errorAlert = page.getByTestId('save-error');
    await expect(errorAlert).toBeVisible({ timeout: 5_000 });
    await expect(errorAlert).toHaveAttribute('role', 'alert');
    await expect(errorAlert).not.toBeEmpty();

    const countsAfter = await inspectIndexedDBCounts(page);
    expect(countsAfter).toEqual(countsBefore);

    await closeSavesDialog(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T2-10-06: Importing corrupt/out-of-bounds save values (CORRUPT_DATA) rejects all 4 invalid variants', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const poseBefore = await readHudPose(page);
    await openSavesDialog(page);

    const corrupt = createCorruptSavePayloads();
    const variants: ReadonlyArray<{ label: string; payload: string }> = [
      { label: 'invalid-book.json', payload: corrupt.invalidBookId },
      { label: 'bad-facing.json', payload: corrupt.outOfRangeFacing },
      { label: 'negative-coords.json', payload: corrupt.negativeCoordinates },
      { label: 'empty-party.json', payload: corrupt.emptyHeroesParty },
    ];

    for (const variant of variants) {
      await uploadJsonFile(
        page,
        page.getByTestId('save-import-input'),
        variant.payload,
        variant.label,
      );
      const errorAlert = page.getByTestId('save-error');
      await expect(errorAlert, `Expected rejection alert for ${variant.label}`).toBeVisible({
        timeout: 5_000,
      });
      await expect(errorAlert).toHaveAttribute('role', 'alert');
    }

    await closeSavesDialog(page);
    const poseAfter = await readHudPose(page);
    expect(poseAfter.book).toBe(poseBefore.book);
    expect(poseAfter.x).toBe(poseBefore.x);
    expect(poseAfter.y).toBe(poseBefore.y);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-10-07: Rolling autosaves cap strictly at MAX_AUTOSAVE_SLOTS (3) and never evict manual saves', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    // Create 2 manual saves that must survive all rolling autosaves.
    await createManualSave(page, 'Manual Alpha');
    await closeSavesDialog(page);
    await createManualSave(page, 'Manual Beta');
    await closeSavesDialog(page);

    // Trigger 5 rest autosaves via DevInspector.
    await openDevInspector(page);
    const restBtn = page.getByTestId('inspector-rest-autosave-btn');
    await expect(restBtn).toBeVisible();
    for (let i = 0; i < 5; i += 1) {
      await restBtn.click();
      await page.waitForTimeout(80);
    }
    await closeDevInspector(page);

    await openSavesDialog(page);
    await expect(page.getByTestId('autosave-slot-item')).toHaveCount(3, { timeout: 5_000 });
    await expect(page.getByTestId('save-slot-item').filter({ hasText: 'Manual Alpha' })).toHaveCount(
      1,
    );
    await expect(page.getByTestId('save-slot-item').filter({ hasText: 'Manual Beta' })).toHaveCount(
      1,
    );
    await closeSavesDialog(page);

    errors.assertClean();
    errors.dispose();
  });

  test('T2-10-08: Overwriting a named save updates in-place and invalid PartyChronicle JSON rejects with alert', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await teleportViaInspector(page, { book: 'book1', mapId: 'book1:world', x: 20, y: 20, facing: 0 });
    await createManualSave(page, 'Campfire');
    await closeSavesDialog(page);

    // Teleport elsewhere and overwrite the exact same slot name.
    await teleportViaInspector(page, { book: 'book1', mapId: 'book1:world', x: 42, y: 36, facing: 2 });
    await openSavesDialog(page);
    await page.getByTestId('save-name-input').fill('Campfire');
    await page.getByTestId('save-create-btn').click();
    await waitForAnimationFrames(page, 2);

    const matchingSlots = page.getByTestId('save-slot-item').filter({ hasText: 'Campfire' });
    await expect(matchingSlots).toHaveCount(1);
    await closeSavesDialog(page);

    // Move away, reload overwritten slot, and confirm updated coordinates (42, 36) were saved.
    await teleportViaInspector(page, { book: 'book1', mapId: 'book1:world', x: 12, y: 12, facing: 1 });
    await openSavesDialog(page);
    await matchingSlots.first().getByTestId('save-load-btn').click();
    await waitForAnimationFrames(page, 3);

    const restored = await readHudPose(page);
    expect(restored.x).toBe(42);
    expect(restored.y).toBe(36);
    expect(restored.facingIndex).toBe(2);

    // Return to TomeLauncher and test invalid PartyChronicle JSON rejection.
    await returnToTomeLauncher(page);
    await page.getByTestId('open-chronicles-btn').click();
    await expect(page.getByTestId('chronicles-dialog')).toBeVisible();

    const corrupt = createCorruptSavePayloads();
    await uploadJsonFile(
      page,
      page.getByTestId('chronicle-import-input'),
      corrupt.corruptChronicle,
      'bad-chronicle.json',
    );

    const chronicleErr = page.getByTestId('chronicle-error');
    await expect(chronicleErr).toBeVisible({ timeout: 5_000 });
    await expect(chronicleErr).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('chronicle-item')).toHaveCount(0);

    await page.getByTestId('chronicles-dialog-close').click();
    errors.assertClean();
    errors.dispose();
  });
});
