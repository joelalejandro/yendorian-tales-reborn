import { expect, test } from '@playwright/test';
import type {
  AttributeKey,
  CharacterClass,
  EquipSlot,
  GameSaveData,
  LightingProfile,
  SkillKey,
} from '../../../src/engine/types';
import {
  attachErrorCollectors,
  gotoApp,
  launchBookFromTome,
  readHudPose,
  readViewportTelemetry,
  waitForTomeReady,
} from '../helpers/app';
import { captureJsonDownload, clearBrowserStorage } from '../helpers/storage';
import {
  assertCanvasNonBlank,
  captureCanvasPng,
  probeWebGL2Context,
  waitForAnimationFrames,
} from '../helpers/webgl';

const CANONICAL_CLASSES: ReadonlySet<CharacterClass> = new Set([
  'fighter',
  'ranger',
  'rogue',
  'paladin',
  'cleric',
  'druid',
  'mage',
  'sorcerer',
  'alchemist',
]);

const CANONICAL_ATTRIBUTES: readonly AttributeKey[] = ['str', 'int', 'wis', 'dex', 'con', 'cha'];

const CANONICAL_SKILLS: readonly SkillKey[] = [
  'slashing',
  'bashing',
  'piercing',
  'archery',
  'shieldParry',
  'dodging',
  'lockpickingTraps',
  'mapping',
  'linguistics',
  'miningAppraisal',
  'arcaneLore',
  'divineLore',
  'merchantry',
];

const CANONICAL_EQUIP_SLOTS: readonly EquipSlot[] = [
  'mainHand',
  'offHand',
  'ranged',
  'ammo',
  'body',
  'helm',
  'boots',
  'cloak',
  'ring',
  'amulet',
];

const CANONICAL_LIGHTING_PROFILES: ReadonlySet<LightingProfile> = new Set([
  'outdoor',
  'town',
  'mine',
  'dungeon',
]);

test.describe('Tier 1 — Area A01: Workspace, Static App Boot & WebGL2 Runtime', () => {
  test.beforeEach(async ({ page }) => {
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
  });

  test('T1-01-01: Initial page load & document metadata', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const response = await page.goto('/', { waitUntil: 'domcontentloaded' });

    expect(response, 'Expected root navigation HTTP response').not.toBeNull();
    expect(response?.status()).toBe(200);

    await waitForTomeReady(page);
    await expect(page).toHaveTitle(/Yendorian Tales Reborn/i);

    const colorSchemeMeta = page.locator('meta[name="color-scheme"]');
    await expect(colorSchemeMeta).toHaveAttribute('content', /dark/i);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-01-02: Preact shell mounts into #app with dark-parchment theme', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await waitForTomeReady(page);

    const appRoot = page.locator('#app');
    await expect(appRoot).toBeVisible();
    await expect(appRoot.locator('h1')).toHaveText(/Yendorian Tales Reborn/i);

    const stage = page.locator('main#game-stage[data-testid="world-viewport"]');
    await expect(stage).toBeAttached();
    await expect(page.locator('#game-canvas')).toBeAttached();

    const styleCheck = await page.evaluate(() => {
      const rootStyle = window.getComputedStyle(document.documentElement);
      const bodyStyle = window.getComputedStyle(document.body);
      return {
        colorScheme: rootStyle.colorScheme || bodyStyle.colorScheme,
        bodyBg: bodyStyle.backgroundColor,
        appChildCount: document.querySelector('#app')?.childElementCount ?? 0,
      };
    });

    expect(styleCheck.appChildCount).toBeGreaterThan(0);
    expect(styleCheck.colorScheme).toMatch(/dark/i);
    expect(styleCheck.bodyBg).not.toBe('rgb(255, 255, 255)');

    errors.assertClean();
    errors.dispose();
  });

  test('T1-01-03: WebGL2 context active under Chromium SwiftShader', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await waitForTomeReady(page);

    const canvas = page.locator('#game-canvas');
    await expect(canvas).toHaveAttribute('role', 'img');
    await expect(canvas).toHaveAttribute('aria-label', 'Yendorian Tales 3D first-person viewport');
    await expect(canvas).toHaveAttribute('data-renderer', 'webgl2');
    await expect(canvas).toHaveAttribute('data-webgl-ready', 'true');

    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box?.width ?? 0).toBeGreaterThan(0);
    expect(box?.height ?? 0).toBeGreaterThan(0);

    const probe = await probeWebGL2Context(page);
    expect(probe.available).toBe(true);
    expect(probe.maxTextureSize).toBeGreaterThanOrEqual(2048);
    expect(probe.canvasWidth).toBeGreaterThan(0);
    expect(probe.canvasHeight).toBeGreaterThan(0);
    expect(probe.webglReadyAttr).toBe('true');

    await launchBookFromTome(page, 'book1');
    await waitForAnimationFrames(page, 3);
    const framePng = await captureCanvasPng(page);
    assertCanvasNonBlank(framePng, { minUniqueColors: 16, minNonBgRatio: 0.15 });

    errors.assertClean();
    errors.dispose();
  });

  test('T1-01-04: Static relative ./ asset base compatibility with zero 404s', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const seenUrls: Array<{ url: string; status: number }> = [];

    page.on('response', (res) => {
      seenUrls.push({ url: res.url(), status: res.status() });
    });

    await page.goto('/', { waitUntil: 'networkidle' });
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const manifestResp = seenUrls.find((entry) => entry.url.includes('/assets/manifest.json'));
    expect(manifestResp, 'Expected manifest.json to be fetched on boot').toBeDefined();
    expect(manifestResp?.status).toBe(200);

    const scriptOrCss = seenUrls.filter(
      (entry) =>
        (entry.url.endsWith('.js') || entry.url.endsWith('.css')) && entry.status === 200,
    );
    expect(scriptOrCss.length).toBeGreaterThan(0);

    const anyErrorStatus = seenUrls.filter((entry) => entry.status >= 400);
    expect(anyErrorStatus).toEqual([]);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-01-05: Canonical runtime defaults align with src/engine/types.ts', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    const telemetry = await readViewportTelemetry(page);
    const hudPose = await readHudPose(page);

    expect(telemetry.screen).toBe('world');
    expect(telemetry.book).toBe('book1');
    expect(Number.isInteger(telemetry.poseX)).toBe(true);
    expect(Number.isInteger(telemetry.poseY)).toBe(true);
    expect([0, 1, 2, 3]).toContain(telemetry.poseFacing);
    expect(['N', 'E', 'S', 'W']).toContain(hudPose.facing);
    expect(telemetry.viewportMode).toBe('widescreen');
    expect(telemetry.hudMode).toBe('modern');
    expect(telemetry.classicStep).toBe(false);
    expect(telemetry.crt).toBe(false);
    expect(CANONICAL_LIGHTING_PROFILES.has(telemetry.lightingProfile)).toBe(true);
    expect(telemetry.loadedChunks).toBeGreaterThanOrEqual(1);

    await expect(page.getByTestId('hud-compass')).toContainText(/^[NESW]|North|East|South|West/i);
    await expect(page.getByTestId('hud-coords')).toContainText(
      new RegExp(`${telemetry.poseX}.*${telemetry.poseY}`),
    );

    errors.assertClean();
    errors.dispose();
  });

  test('T1-01-06: Exported initial save reflects canonical 4-hero RPG taxonomy', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await waitForTomeReady(page);
    await launchBookFromTome(page, 'book1');

    await page.getByTestId('hud-saves-btn').click();
    const saveDialog = page.getByTestId('save-dialog');
    await expect(saveDialog).toBeVisible();

    await page.getByTestId('save-name-input').fill('Canonical Taxonomy Save');
    await page.getByTestId('save-create-btn').click();

    const firstSlot = page.getByTestId('save-slot-item').first();
    await expect(firstSlot).toBeVisible();

    const downloaded = await captureJsonDownload(page, async () => {
      await firstSlot.getByTestId('save-export-btn').click();
    });

    const save = downloaded.parsed as GameSaveData;
    expect(save.schemaVersion).toBe(1);
    expect(save.book).toBe('book1');
    expect(Array.isArray(save.party.heroes)).toBe(true);
    expect(save.party.heroes).toHaveLength(4);

    for (const hero of save.party.heroes) {
      expect(CANONICAL_CLASSES.has(hero.characterClass)).toBe(true);
      expect(hero.name.trim().length).toBeGreaterThan(0);

      for (const attrKey of CANONICAL_ATTRIBUTES) {
        expect(typeof hero.attributes[attrKey]).toBe('number');
        expect(hero.attributes[attrKey]).toBeGreaterThan(0);
      }
      for (const skillKey of CANONICAL_SKILLS) {
        expect(typeof hero.skills[skillKey]).toBe('number');
        expect(hero.skills[skillKey]).toBeGreaterThanOrEqual(0);
      }
      for (const slotKey of CANONICAL_EQUIP_SLOTS) {
        expect(Object.prototype.hasOwnProperty.call(hero.equipment, slotKey)).toBe(true);
      }
    }

    await page.getByTestId('save-dialog-close').click();
    errors.assertClean();
    errors.dispose();
  });
});
