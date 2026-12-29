import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  closeDevInspector,
  closeSettingsDialog,
  fetchAssetManifest,
  findCellNeighborInAssetMap,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  openSettingsDialog,
  readViewportTelemetry,
  resolveAssetUrl,
  setInspectorToggle,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import {
  assertAudioHealthy,
  assertCaveReverbEngaged,
  assertGainReached,
  assertSfxTriggered,
  installWebAudioSpy,
  markAudioCheckpoint,
} from '../helpers/audio';
import { pressInteract } from '../helpers/input';
import { clearBrowserStorage } from '../helpers/storage';

test.describe('Tier 1 — Area A09: Digitized .VOC->.WAV SFX Manager & Cave Reverb', () => {
  test.beforeEach(async ({ page }) => {
    await installWebAudioSpy(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');
  });

  test('T1-09-01: .VOC->.WAV SFX audition fetches HTTP 200 and decodes cleanly for Book 2 & Book 3', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const manifest = await fetchAssetManifest(page);
    const b2Clip = manifest.audio.sfx.find((s) => s.book === 'book2');
    const b3Clip = manifest.audio.sfx.find((s) => s.book === 'book3');
    expect(b2Clip, 'Expected Book 2 WAV SFX entry in manifest').toBeDefined();
    expect(b3Clip, 'Expected Book 3 WAV SFX entry in manifest').toBeDefined();
    if (!b2Clip || !b3Clip) return;

    await openDevInspector(page);
    const sfxSelect = page.getByTestId('inspector-sfx-select');
    const sfxPlay = page.getByTestId('inspector-sfx-play');

    for (const clip of [b2Clip, b3Clip]) {
      // Verify static .WAV asset returns HTTP 200 with valid RIFF/WAVE header (immune to SfxManager.preload cache hits)
      const assetResp = await page.request.get(resolveAssetUrl(clip.path));
      expect(assetResp.status(), `Expected HTTP 200 for ${clip.path}`).toBe(200);
      const assetBuf = await assetResp.body();
      expect(assetBuf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(assetBuf.subarray(8, 12).toString('ascii')).toBe('WAVE');

      const checkpoint = await markAudioCheckpoint(page);
      await sfxSelect.selectOption(clip.id);
      await sfxPlay.click();

      await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-sfx-last', clip.id, {
        timeout: 6_000,
      });
      await expect(page.getByTestId('inspector-audio-status')).toContainText(/\S+/);
      await assertSfxTriggered(page, checkpoint, 1);
    }

    await closeDevInspector(page);
    await assertAudioHealthy(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T1-09-02: World interactions (door/chest) trigger digitized SFX playback', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    let mapId = 'book1:town';
    let target = await findCellNeighborInAssetMap(page, 'book1', mapId, 'unlockedDoor');
    if (!target) {
      mapId = 'book1:mine';
      target =
        (await findCellNeighborInAssetMap(page, 'book1', mapId, 'unlockedDoor')) ??
        (await findCellNeighborInAssetMap(page, 'book1', mapId, 'chest'));
    }
    expect(target, 'Expected an interactive door or chest in Book I').not.toBeNull();
    if (!target) return;

    await teleportViaInspector(page, {
      book: 'book1',
      mapId,
      x: target.standX,
      y: target.standY,
      facing: target.facing,
    });

    const checkpoint = await markAudioCheckpoint(page);
    await pressInteract(page, 'Space', 300);

    await assertSfxTriggered(page, checkpoint, 1);
    const telemetry = await readViewportTelemetry(page);
    expect(telemetry.sfxLast.length).toBeGreaterThan(0);

    await assertAudioHealthy(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T1-09-03: Positional distance attenuation & stereo pan audition executes cleanly', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const manifest = await fetchAssetManifest(page);
    const firstClip = manifest.audio.sfx[0];
    expect(firstClip).toBeDefined();
    if (!firstClip) return;

    await openDevInspector(page);
    await page.getByTestId('inspector-sfx-select').selectOption(firstClip.id);

    // Distant left-panned clip
    await page.getByTestId('inspector-sfx-distance').fill('6');
    await page.getByTestId('inspector-sfx-pan').fill('-0.75');
    const cpLeft = await markAudioCheckpoint(page);
    await page.getByTestId('inspector-sfx-play').click();
    await assertSfxTriggered(page, cpLeft, 1);

    // Nearby right-panned clip
    await page.getByTestId('inspector-sfx-distance').fill('2');
    await page.getByTestId('inspector-sfx-pan').fill('0.75');
    const cpRight = await markAudioCheckpoint(page);
    await page.getByTestId('inspector-sfx-play').click();
    await assertSfxTriggered(page, cpRight, 1);

    await closeDevInspector(page);
    await assertAudioHealthy(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T1-09-04: SFX volume slider adjusts SFX gain independently of Music Volume', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await openSettingsDialog(page);
    const musicBefore = Number.parseFloat(
      await page.getByTestId('setting-music-volume').inputValue(),
    );

    const checkpoint = await markAudioCheckpoint(page);
    const sfxSlider = page.getByTestId('setting-sfx-volume');
    await sfxSlider.fill('0.5');
    await sfxSlider.dispatchEvent('input');
    await sfxSlider.dispatchEvent('change');

    await assertGainReached(page, 0.5, checkpoint, 0.1);
    await closeSettingsDialog(page);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
    await openSettingsDialog(page);

    const persistedSfx = Number.parseFloat(await sfxSlider.inputValue());
    const persistedMusic = Number.parseFloat(
      await page.getByTestId('setting-music-volume').inputValue(),
    );
    expect(Math.abs(persistedSfx - 0.5)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(persistedMusic - musicBefore)).toBeLessThanOrEqual(0.05);
    await closeSettingsDialog(page);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-09-05: SFX / master mute toggle suppresses playback cleanly without blocking interactions', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    const muteCheckpoint = await markAudioCheckpoint(page);
    await openSettingsDialog(page);
    await page.getByTestId('setting-mute').setChecked(true);
    await closeSettingsDialog(page);

    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-muted', 'true');
    await expect(page.getByTestId('hud-mute-btn')).toHaveAttribute('aria-pressed', 'true');
    await assertGainReached(page, 0, muteCheckpoint, 0.05);

    // Auditioning an SFX while muted remains responsive and error-free
    await openDevInspector(page);
    await page.getByTestId('inspector-sfx-play').click();
    await page.waitForTimeout(150);
    await closeDevInspector(page);

    await assertAudioHealthy(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T1-09-06: Procedural dungeon cave reverb ConvolverNode toggles cleanly in mine', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: 16,
      y: 16,
      facing: 0,
    });

    await setInspectorToggle(page, 'reverb', true);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute(
      'data-reverb-enabled',
      'true',
    );

    // Play an SFX in the mine to verify ConvolverNode IR chain is active
    await openDevInspector(page);
    await page.getByTestId('inspector-sfx-play').click();
    await assertCaveReverbEngaged(page);
    await closeDevInspector(page);

    // Disable dungeon cave reverb and verify DOM + Settings state synchronize
    await setInspectorToggle(page, 'reverb', false);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute(
      'data-reverb-enabled',
      'false',
    );

    await openSettingsDialog(page);
    await expect(page.getByTestId('setting-reverb')).not.toBeChecked();
    await closeSettingsDialog(page);

    await assertAudioHealthy(page);
    errors.assertClean();
    errors.dispose();
  });
});
