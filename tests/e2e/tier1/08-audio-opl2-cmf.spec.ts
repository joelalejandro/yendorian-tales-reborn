import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  closeDevInspector,
  closeSettingsDialog,
  fetchAssetManifest,
  gotoApp,
  launchBookFromTome,
  openDevInspector,
  openSettingsDialog,
  readViewportTelemetry,
  resolveAssetUrl,
  returnToTomeLauncher,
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
import { clearBrowserStorage } from '../helpers/storage';

test.describe('Tier 1 — Area A08: OPL2 FM .CMF Music Synthesizer & Mood Crossfade', () => {
  test.beforeEach(async ({ page }) => {
    await installWebAudioSpy(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);
  });

  test('T1-08-01: OPL2 AudioWorklet initializes cleanly on first user gesture', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    await launchBookFromTome(page, 'book1');
    const health = await assertAudioHealthy(page);
    expect(health.contextStates).toContain('running');

    const active = await assertOpl2SynthActive(page);
    expect(active.workletModules.length).toBeGreaterThanOrEqual(1);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-08-02: Title screen activates title music mood with valid manifest .CMF track', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const manifest = await fetchAssetManifest(page);
    const validTrackIds = new Set(manifest.audio.cmf.map((t) => t.id));

    // User gesture on TomeLauncher unlocks AudioContext for title theme
    await openSettingsDialog(page);
    await closeSettingsDialog(page);

    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-music-mood', 'title', {
      timeout: 5_000,
    });
    await expect
      .poll(async () => (await readViewportTelemetry(page)).musicTrack, { timeout: 6_000 })
      .not.toBe('');

    const telemetry = await readViewportTelemetry(page);
    expect(validTrackIds.has(telemetry.musicTrack)).toBe(true);
    await assertOpl2SynthActive(page);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-08-03: Contextual mood crossfade across overworld, town, and mine', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await launchBookFromTome(page, 'book1');
    await assertOpl2SynthActive(page);
    await expect(page.getByTestId('world-viewport')).toHaveAttribute(
      'data-music-mood',
      'overworld',
      { timeout: 6_000 },
    );

    const beforeTownMs = await markAudioCheckpoint(page);
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:town',
      x: 16,
      y: 16,
      facing: 0,
    });
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-music-mood', 'town', {
      timeout: 6_000,
    });
    await assertCrossfadeOrTrackSwitch(page, beforeTownMs);

    const beforeMineMs = await markAudioCheckpoint(page);
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: 16,
      y: 16,
      facing: 0,
    });
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-music-mood', 'mine', {
      timeout: 6_000,
    });
    await assertCrossfadeOrTrackSwitch(page, beforeMineMs);

    await assertAudioHealthy(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T1-08-04: Auditioning Ch.2 & Tyrants .CMF tracks fetches HTTP 200 and plays natively', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const manifest = await fetchAssetManifest(page);
    const book2Tracks = manifest.audio.cmf.filter((t) => t.book === 'book2');
    const book3Tracks = manifest.audio.cmf.filter((t) => t.book === 'book3');
    expect(book2Tracks.length, 'Expected at least one Book 2 CMF track').toBeGreaterThan(0);
    expect(book3Tracks.length, 'Expected at least one Book 3 CMF track').toBeGreaterThan(0);

    await launchBookFromTome(page, 'book1');
    await openDevInspector(page);

    const initialTrack =
      (await page.getByTestId('world-viewport').getAttribute('data-music-track')) ?? '';
    const book2Track = book2Tracks.find((t) => t.id !== initialTrack) ?? book2Tracks[0];
    const book3Track = book3Tracks.find((t) => t.id !== initialTrack) ?? book3Tracks[0];
    expect(book2Track, 'Expected at least one Book 2 CMF track').toBeDefined();
    expect(book3Track, 'Expected at least one Book 3 CMF track').toBeDefined();
    if (!book2Track || !book3Track) return;

    const cmfSelect = page.getByTestId('inspector-cmf-select');
    const cmfPlay = page.getByTestId('inspector-cmf-play');
    const cmfStop = page.getByTestId('inspector-cmf-stop');

    for (const track of [book2Track, book3Track]) {
      // Verify static .CMF asset returns HTTP 200 with authentic CTMF v1.1 header (immune to in-memory cache hits)
      const assetResp = await page.request.get(resolveAssetUrl(track.path));
      expect(assetResp.status(), `Expected HTTP 200 for ${track.path}`).toBe(200);
      const assetBuf = await assetResp.body();
      expect(assetBuf.subarray(0, 4).toString('ascii')).toBe('CTMF');

      const activeTrack =
        (await page.getByTestId('world-viewport').getAttribute('data-music-track')) ?? '';
      if (activeTrack === track.id) {
        await cmfStop.click();
      }
      const checkpoint = await markAudioCheckpoint(page);
      await cmfSelect.selectOption(track.id);
      await cmfPlay.click();

      await expect(page.getByTestId('world-viewport')).toHaveAttribute(
        'data-music-track',
        track.id,
        { timeout: 6_000 },
      );
      await expect(page.getByTestId('inspector-audio-status')).toContainText(/\S+/);
      await assertOpl2SynthActive(page);
      await assertCrossfadeOrTrackSwitch(page, checkpoint);
    }

    await closeDevInspector(page);
    await assertAudioHealthy(page);
    errors.assertClean();
    errors.dispose();
  });

  test('T1-08-05: Music volume slider adjusts WebAudio output gain live & persists across screens', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await launchBookFromTome(page, 'book1');
    await assertOpl2SynthActive(page);

    const checkpoint = await markAudioCheckpoint(page);
    await openSettingsDialog(page);

    const slider = page.getByTestId('setting-music-volume');
    await slider.fill('0.35');
    await slider.dispatchEvent('input');
    await slider.dispatchEvent('change');

    await assertGainReached(page, 0.35, checkpoint, 0.1);
    await closeSettingsDialog(page);

    await returnToTomeLauncher(page);
    await launchBookFromTome(page, 'book1');
    await openSettingsDialog(page);
    const persisted = Number.parseFloat(await slider.inputValue());
    expect(Math.abs(persisted - 0.35)).toBeLessThanOrEqual(0.05);
    await closeSettingsDialog(page);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-08-06: Mute toggle silences OPL2 music while retaining active song', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    await launchBookFromTome(page, 'book1');
    await assertOpl2SynthActive(page);

    await expect
      .poll(async () => (await readViewportTelemetry(page)).musicTrack, { timeout: 6_000 })
      .not.toBe('');
    const activeTrackBefore = (await readViewportTelemetry(page)).musicTrack;

    const muteBtn = page.getByTestId('hud-mute-btn');
    const muteCheckpoint = await markAudioCheckpoint(page);
    await muteBtn.click();

    await expect(muteBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-muted', 'true');
    await assertGainReached(page, 0, muteCheckpoint, 0.05);

    const telemetryMuted = await readViewportTelemetry(page);
    expect(telemetryMuted.musicTrack).toBe(activeTrackBefore);

    // Unmute resumes cleanly
    const unmuteCheckpoint = await markAudioCheckpoint(page);
    await muteBtn.click();
    await expect(muteBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-muted', 'false');

    const audioAfter = await getAudioTelemetry(page);
    expect(audioAfter.errors).toEqual([]);
    expect(audioAfter.gainEvents.some((ev) => ev.timestamp >= unmuteCheckpoint && ev.value > 0.1)).toBe(
      true,
    );

    errors.assertClean();
    errors.dispose();
  });
});
