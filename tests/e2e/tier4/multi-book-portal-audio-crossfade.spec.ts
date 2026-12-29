import { expect, test } from '@playwright/test';
import {
  attachErrorCollectors,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  readViewportTelemetry,
  returnToTomeLauncher,
  teleportViaInspector,
  waitForTomeReady,
  waitForWorldReady,
} from '../helpers/app';
import {
  assertAudioHealthy,
  assertCaveReverbEngaged,
  assertCrossfadeOrTrackSwitch,
  assertGainReached,
  assertOpl2SynthActive,
  getAudioTelemetry,
  installWebAudioSpy,
  markAudioCheckpoint,
} from '../helpers/audio';
import { assertCanvasNonBlank, captureCanvasPng, waitForAnimationFrames } from '../helpers/webgl';

test.describe('Tier 4 — T4-10: Multi-Book Portal & OPL2 Audio Mood Crossfade Journey', () => {
  test('T4-10: Tome title -> Book I overworld -> town -> mine + cave reverb -> cutscene -> Ch.2 & Tyrants with bounded worklets & mid-transition mute', async ({
    page,
  }) => {
    test.setTimeout(60_000);

    const errors = attachErrorCollectors(page);
    await installWebAudioSpy(page);

    // 1. Boot TomeLauncher and unlock WebAudio on title screen
    await gotoApp(page);
    await waitForTomeReady(page);
    await page.getByTestId('book-card-book1').click();
    await waitForAnimationFrames(page, 2);

    const tomeTel = await readViewportTelemetry(page);
    expect(tomeTel.musicMood).toBe('title');

    // 2. Book I Overworld (overworld mood)
    const overworldCp = await markAudioCheckpoint(page);
    await launchBookFromTome(page, 'book1');
    const overworldTel = await readViewportTelemetry(page);
    expect(overworldTel.book).toBe('book1');
    expect(overworldTel.mapId).toBe('book1:world');
    expect(overworldTel.musicMood).toBe('overworld');
    await assertOpl2SynthActive(page);
    await assertCrossfadeOrTrackSwitch(page, overworldCp);
    assertCanvasNonBlank(await captureCanvasPng(page));

    // 3. Book I Town (town mood crossfade)
    const townCell = await findPassableCorridorInAssetMap(page, 'book1', 'book1:town', 2);
    expect(townCell).not.toBeNull();
    if (!townCell) {
      throw new Error('Expected passable cell in book1:town');
    }

    const townCp = await markAudioCheckpoint(page);
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:town',
      x: townCell.startX,
      y: townCell.startY,
      facing: townCell.facing,
    });
    const townTel = await readViewportTelemetry(page);
    expect(townTel.mapId).toBe('book1:town');
    expect(townTel.musicMood).toBe('town');
    await assertCrossfadeOrTrackSwitch(page, townCp);
    assertCanvasNonBlank(await captureCanvasPng(page));

    // 4. Book I Mine (mine mood crossfade + cave reverb ConvolverNode)
    const mineCell = await findPassableCorridorInAssetMap(page, 'book1', 'book1:mine', 2);
    expect(mineCell).not.toBeNull();
    if (!mineCell) {
      throw new Error('Expected passable cell in book1:mine');
    }

    const mineCp = await markAudioCheckpoint(page);
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: 'book1:mine',
      x: mineCell.startX,
      y: mineCell.startY,
      facing: mineCell.facing,
    });
    const mineTel = await readViewportTelemetry(page);
    expect(mineTel.mapId).toBe('book1:mine');
    expect(mineTel.musicMood).toBe('mine');
    expect(mineTel.reverbEnabled).toBe(true);
    await assertCrossfadeOrTrackSwitch(page, mineCp);
    await assertCaveReverbEngaged(page);

    // 5. Mid-transition Mute -> Cutscene -> Chapter 2 -> Unmute
    const muteCp = await markAudioCheckpoint(page);
    await page.getByTestId('hud-mute-btn').click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-muted', 'true');
    await expect(page.getByTestId('hud-mute-btn')).toHaveAttribute('aria-pressed', 'true');
    await assertGainReached(page, 0, muteCp, 0.02);

    // Transition while muted to Tome -> Cutscene (cutscene mood)
    await returnToTomeLauncher(page);
    await page.getByTestId('cutscene-book2').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-screen', 'cutscene', {
      timeout: 10_000,
    });
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-music-mood', 'cutscene');

    // Skip cutscene -> Chapter 2 world
    await page.getByTestId('cutscene-skip-btn').click();
    await waitForWorldReady(page);
    await expect(page.getByTestId('cutscene-player')).toBeHidden();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-book', 'book2');

    // Unmute in Chapter 2 and verify audio restores cleanly
    const unmuteCp = await markAudioCheckpoint(page);
    const muteBtn = page.getByTestId('hud-mute-btn');
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-muted', 'true');
    await muteBtn.click();
    await expect(page.getByTestId('world-viewport')).toHaveAttribute('data-muted', 'false');
    await expect(muteBtn).toHaveAttribute('aria-pressed', 'false');
    await assertCrossfadeOrTrackSwitch(page, unmuteCp);
    await assertOpl2SynthActive(page);
    assertCanvasNonBlank(await captureCanvasPng(page));

    // 6. Crossfade into Tyrants of Thaine world
    const y3Cell = await findPassableCorridorInAssetMap(page, 'book3', 'book3:world', 2);
    expect(y3Cell).not.toBeNull();
    if (!y3Cell) {
      throw new Error('Expected passable cell in book3:world');
    }

    const tyrantsCp = await markAudioCheckpoint(page);
    await teleportViaInspector(page, {
      book: 'book3',
      mapId: 'book3:world',
      x: y3Cell.startX,
      y: y3Cell.startY,
      facing: y3Cell.facing,
    });
    const tyrantsTel = await readViewportTelemetry(page);
    expect(tyrantsTel.book).toBe('book3');
    expect(tyrantsTel.mapId).toBe('book3:world');
    await assertCrossfadeOrTrackSwitch(page, tyrantsCp);
    assertCanvasNonBlank(await captureCanvasPng(page));

    // 7. Verify bounded AudioWorkletNode count (zero leaks across 6+ transitions) & clean health
    const audioSnapshot = await getAudioTelemetry(page);
    const activeWorklets = audioSnapshot.workletNodes.filter(
      (n) => n.connected && !n.disconnected,
    );
    expect(activeWorklets.length).toBeGreaterThanOrEqual(1);
    expect(activeWorklets.length).toBeLessThanOrEqual(4);
    await assertAudioHealthy(page);
    errors.assertClean();
  });
});
