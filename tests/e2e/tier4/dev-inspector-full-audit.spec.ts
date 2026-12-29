import { expect, test } from '@playwright/test';
import type { BookId, GameSaveData } from '../../../src/engine/types';
import {
  attachErrorCollectors,
  closeDevInspector,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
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
import { pressHotkey } from '../helpers/input';
import {
  assertCanvasNonBlank,
  captureCanvasPng,
  FULL_CANVAS_CROP,
  waitForAnimationFrames,
} from '../helpers/webgl';

test.describe('Tier 4 — T4-07: DevInspector Full Asset, Monster, Audio & Save JSON Audit', () => {
  test('T4-07: Open via Backquote -> audit cell flags across all 3 books -> VGA texture & 10-frame monster preview -> .CMF/.VOC audition -> Save JSON', async ({
    page,
  }) => {
    test.setTimeout(60_000);

    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    // 1. Boot TomeLauncher, launch Book I, and open DevInspector via Backquote (`)
    await gotoApp(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await pressHotkey(page, 'Backquote');
    const inspector = page.getByTestId('dev-inspector');
    await expect(inspector).toBeVisible();
    await expect(inspector).toHaveAttribute('role', 'region');

    // 2. Audit cell flags across all 3 books (Book I world/town/mine, Ch.2, Tyrants)
    const auditTargets: ReadonlyArray<{ readonly book: BookId; readonly mapId: string }> = [
      { book: 'book1', mapId: 'book1:world' },
      { book: 'book1', mapId: 'book1:town' },
      { book: 'book1', mapId: 'book1:mine' },
      { book: 'book2', mapId: 'book2:world' },
      { book: 'book3', mapId: 'book3:world' },
    ];

    const cellFlags = page.getByTestId('inspector-cell-flags');
    for (const target of auditTargets) {
      const corridor = await findPassableCorridorInAssetMap(page, target.book, target.mapId, 2);
      expect(corridor, `Expected passable cell in ${target.mapId}`).not.toBeNull();
      if (!corridor) {
        continue;
      }

      await teleportViaInspector(page, {
        book: target.book,
        mapId: target.mapId,
        x: corridor.startX,
        y: corridor.startY,
        facing: corridor.facing,
        keepOpen: true,
      });

      await expect(cellFlags).toBeVisible();
      const kind = await cellFlags.getAttribute('data-cell-kind');
      const passable = await cellFlags.getAttribute('data-cell-passable');
      const rawFlags = await cellFlags.getAttribute('data-cell-raw-flags');
      expect(kind).toBeTruthy();
      expect(passable).toBe('true');
      expect(rawFlags).not.toBeNull();
      const flagsText = (await cellFlags.textContent()) ?? '';
      expect(flagsText.trim().length).toBeGreaterThan(0);

      const framePng = await captureCanvasPng(page);
      assertCanvasNonBlank(framePng, { minStdDev: 1.5, minNonBgRatio: 0.03 });
    }

    // 3. Audit VGA texture atlas viewer across multiple atlases
    const atlasSelect = page.getByTestId('inspector-atlas-select');
    await expect(atlasSelect).toBeVisible();
    const atlasValues = await atlasSelect.evaluate((el) =>
      el instanceof HTMLSelectElement ? Array.from(el.options).map((o) => o.value) : [],
    );
    expect(atlasValues.length).toBeGreaterThanOrEqual(2);

    const texturePreview = page.getByTestId('inspector-texture-preview');
    await expect(texturePreview).toBeVisible();

    const firstAtlas = atlasValues[0];
    if (firstAtlas) {
      await atlasSelect.selectOption(firstAtlas);
      await waitForAnimationFrames(page, 2);
      const texPngA = await captureCanvasPng(page, '[data-testid="inspector-texture-preview"]');
      assertCanvasNonBlank(texPngA, { region: FULL_CANVAS_CROP, minStdDev: 1.5, minNonBgRatio: 0.02 });
    }

    const secondAtlas =
      atlasValues.find((v) => v.includes('book1') || v.includes('rail') || v.includes('vein')) ??
      atlasValues[1];
    if (secondAtlas) {
      await atlasSelect.selectOption(secondAtlas);
      await waitForAnimationFrames(page, 2);
      const texPngB = await captureCanvasPng(page, '[data-testid="inspector-texture-preview"]');
      assertCanvasNonBlank(texPngB, { region: FULL_CANVAS_CROP, minStdDev: 1.5, minNonBgRatio: 0.02 });
    }

    // 4. Audit 10-frame monster preview (idle/attack/pain, idleMode, translucent metadata)
    const monsterSelect = page.getByTestId('inspector-monster-select');
    await expect(monsterSelect).toBeVisible();
    const monsterValues = await monsterSelect.evaluate((el) =>
      el instanceof HTMLSelectElement ? Array.from(el.options).map((o) => o.value) : [],
    );
    expect(monsterValues.length).toBeGreaterThan(0);

    const monsterCanvas = page.getByTestId('inspector-monster-canvas');
    await expect(monsterCanvas).toBeVisible();

    await page.getByTestId('inspector-anim-idle').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'idle');
    const idleMode = await monsterCanvas.getAttribute('data-idle-mode');
    expect(['static', 'pingPong', 'loop']).toContain(idleMode);
    const translucentAttr = await monsterCanvas.getAttribute('data-translucent');
    expect(['true', 'false']).toContain(translucentAttr);
    await waitForAnimationFrames(page, 2);
    const idleFramePng = await captureCanvasPng(page, '[data-testid="inspector-monster-canvas"]');
    assertCanvasNonBlank(idleFramePng, { region: FULL_CANVAS_CROP, minStdDev: 1.5, minNonBgRatio: 0.02 });

    await page.getByTestId('inspector-anim-attack').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'attack');
    const attackIdx = Number.parseInt(
      (await monsterCanvas.getAttribute('data-frame-index')) ?? '-1',
      10,
    );
    expect(attackIdx).toBeGreaterThanOrEqual(6);
    expect(attackIdx).toBeLessThanOrEqual(8);

    await page.getByTestId('inspector-anim-pain').click();
    await expect(monsterCanvas).toHaveAttribute('data-anim-state', 'pain');
    const painIdx = Number.parseInt(
      (await monsterCanvas.getAttribute('data-frame-index')) ?? '-1',
      10,
    );
    expect(painIdx).toBe(9);

    // 5. Audition .CMF OPL2 tracks and .VOC -> .WAV SFX from Ch.2 & Tyrants
    const cmfSelect = page.getByTestId('inspector-cmf-select');
    const cmfValues = await cmfSelect.evaluate((el) =>
      el instanceof HTMLSelectElement ? Array.from(el.options).map((o) => o.value) : [],
    );
    expect(cmfValues.length).toBeGreaterThanOrEqual(2);

    const ch2Cmf = cmfValues.find((v) => v.includes('book2')) ?? cmfValues[0];
    const y3Cmf = cmfValues.find((v) => v.includes('book3')) ?? cmfValues[1];

    if (ch2Cmf) {
      await cmfSelect.selectOption(ch2Cmf);
      const cp1 = await markAudioCheckpoint(page);
      await page.getByTestId('inspector-cmf-play').click();
      await assertCrossfadeOrTrackSwitch(page, cp1);
    }

    if (y3Cmf) {
      await cmfSelect.selectOption(y3Cmf);
      const cp2 = await markAudioCheckpoint(page);
      await page.getByTestId('inspector-cmf-play').click();
      await assertCrossfadeOrTrackSwitch(page, cp2);
    }

    await page.getByTestId('inspector-cmf-stop').click();

    const sfxSelect = page.getByTestId('inspector-sfx-select');
    const sfxValues = await sfxSelect.evaluate((el) =>
      el instanceof HTMLSelectElement ? Array.from(el.options).map((o) => o.value) : [],
    );
    expect(sfxValues.length).toBeGreaterThanOrEqual(2);

    const ch2Sfx = sfxValues.find((v) => v.includes('book2')) ?? sfxValues[0];
    const y3Sfx = sfxValues.find((v) => v.includes('book3')) ?? sfxValues[1];

    await page.getByTestId('inspector-sfx-distance').fill('2');
    await page.getByTestId('inspector-sfx-pan').fill('-0.4');
    if (ch2Sfx) {
      await sfxSelect.selectOption(ch2Sfx);
      const sfxCp1 = await markAudioCheckpoint(page);
      await page.getByTestId('inspector-sfx-play').click();
      await assertSfxTriggered(page, sfxCp1, 1);
    }

    await page.getByTestId('inspector-sfx-distance').fill('1');
    await page.getByTestId('inspector-sfx-pan').fill('0.4');
    if (y3Sfx) {
      await sfxSelect.selectOption(y3Sfx);
      const sfxCp2 = await markAudioCheckpoint(page);
      await page.getByTestId('inspector-sfx-play').click();
      await assertSfxTriggered(page, sfxCp2, 1);
    }

    await expect(page.getByTestId('inspector-audio-status')).not.toHaveText('');
    await assertAudioHealthy(page);

    // 6. Audit live Save JSON panel for valid schemaVersion 1 GameSaveData
    const saveJsonTextarea = page.getByTestId('inspector-save-json');
    await expect(saveJsonTextarea).toBeVisible();
    const rawSaveJson = await saveJsonTextarea.inputValue();
    expect(rawSaveJson.trim().length).toBeGreaterThan(20);

    const parsedSave = JSON.parse(rawSaveJson) as GameSaveData;
    expect(parsedSave.schemaVersion).toBe(1);
    expect(['book1', 'book2', 'book3']).toContain(parsedSave.book);
    expect(typeof parsedSave.mapId).toBe('string');
    expect(parsedSave.party.heroes.length).toBe(4);
    expect(parsedSave.world).toBeDefined();
    expect(parsedSave.settings).toBeDefined();

    // 7. Close DevInspector cleanly and confirm zero errors
    await closeDevInspector(page);
    await expect(inspector).toBeHidden();
    errors.assertClean();
  });
});
