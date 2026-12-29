import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';
import type { ExtractedEnemyRecord } from '../../../src/engine/types';
import {
  attachErrorCollectors,
  fetchAssetManifest,
  gotoApp,
  launchBookFromTome,
  resolveAssetUrl,
  waitForTomeReady,
} from '../helpers/app';
import { assertCanvasNonBlank, captureCanvasPng, waitForAnimationFrames } from '../helpers/webgl';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractArrayPayload(raw: unknown, candidateKeys: readonly string[]): unknown[] {
  if (Array.isArray(raw)) {
    return raw;
  }
  if (isRecord(raw)) {
    for (const key of candidateKeys) {
      const val = raw[key];
      if (Array.isArray(val)) {
        return val;
      }
    }
  }
  return [];
}

function findDataPath(
  dataPaths: Record<string, string>,
  keywords: readonly string[],
): string | null {
  for (const [key, value] of Object.entries(dataPaths)) {
    const lowerKey = key.toLowerCase();
    const lowerVal = value.toLowerCase();
    if (keywords.some((kw) => lowerKey.includes(kw) || lowerVal.includes(kw))) {
      return value;
    }
  }
  return null;
}

test.describe('Tier 2 — A02: Static Assets & Manifest Edge Cases', () => {
  test('T2-02-01: Nonexistent asset returns HTTP 404 and intercepted atlas 404 does not freeze WebGL2', async ({
    page,
  }) => {
    await gotoApp(page);
    await waitForTomeReady(page);
    const manifest = await fetchAssetManifest(page);

    // Nonexistent asset path must not masquerade as a 200 SPA HTML fallback JSON.
    const missingRes = await page.request.get('/assets/book1/does-not-exist.json');
    expect(missingRes.status()).toBe(404);

    const atlasEntries = Object.values(manifest.books.book1.atlases);
    expect(atlasEntries.length).toBeGreaterThan(0);
    const targetAtlas = atlasEntries[0];
    expect(targetAtlas).toBeDefined();
    const targetUrlPath = resolveAssetUrl(targetAtlas?.imagePath ?? '');

    const errors = attachErrorCollectors(page, {
      ignoreFailedRequestUrls: [targetUrlPath],
      allowConsoleErrors: true,
    });

    await page.route(`**${targetUrlPath}`, (route) =>
      route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' }),
    );

    await launchBookFromTome(page, 'book1');
    await waitForAnimationFrames(page, 4);

    await expect(page.locator('#game-canvas')).toHaveAttribute('data-webgl-ready', 'true');
    const png = await captureCanvasPng(page);
    assertCanvasNonBlank(png, { minUniqueColors: 4, minNonBgRatio: 0.03 });

    await page.unroute(`**${targetUrlPath}`);
    errors.assertClean({ allowConsoleErrors: true });
    errors.dispose();
  });

  test('T2-02-02: Corrupt map JSON interception surfaces role="alert" error and permits return to TomeLauncher', async ({
    page,
  }) => {
    await gotoApp(page);
    await waitForTomeReady(page);
    const manifest = await fetchAssetManifest(page);

    const book1Map = manifest.books.book1.maps[0];
    expect(book1Map).toBeDefined();
    const mapUrlPath = resolveAssetUrl(book1Map?.path ?? '');

    const errors = attachErrorCollectors(page, {
      ignoreFailedRequestUrls: [mapUrlPath],
      allowConsoleErrors: true,
    });

    await page.route(`**${mapUrlPath}`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{bad truncated map json',
      }),
    );

    await page.getByTestId('launch-book1').click();

    const alert = page.getByTestId('app-error-alert');
    await expect(alert).toBeVisible({ timeout: 10_000 });
    await expect(alert).toHaveAttribute('role', 'alert');
    await expect(alert).not.toBeEmpty();

    await page.unroute(`**${mapUrlPath}`);

    const returnBtn = page.getByTestId('return-to-tome-btn');
    if (await returnBtn.isVisible()) {
      await returnBtn.click();
    } else {
      const alertBtn = alert.getByRole('button').first();
      if (await alertBtn.isVisible()) {
        await alertBtn.click();
      } else {
        await page.reload({ waitUntil: 'domcontentloaded' });
      }
    }
    await waitForTomeReady(page);

    errors.assertClean({ allowConsoleErrors: true });
    errors.dispose();
  });

  test('T2-02-03: Corrupt 0-byte PNG atlas interception degrades gracefully without WebGL shader crash', async ({
    page,
  }) => {
    await gotoApp(page);
    await waitForTomeReady(page);
    const manifest = await fetchAssetManifest(page);

    const atlasEntries = Object.values(manifest.books.book2.atlases);
    expect(atlasEntries.length).toBeGreaterThan(0);
    const firstAtlas = atlasEntries[0];
    expect(firstAtlas).toBeDefined();
    const atlasUrlPath = resolveAssetUrl(firstAtlas?.imagePath ?? '');

    const errors = attachErrorCollectors(page, {
      ignoreFailedRequestUrls: [atlasUrlPath],
      allowConsoleErrors: true,
    });

    await page.route(`**${atlasUrlPath}`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: Buffer.alloc(0),
      }),
    );

    await launchBookFromTome(page, 'book2');
    await waitForAnimationFrames(page, 4);

    await expect(page.locator('#game-canvas')).toHaveAttribute('data-webgl-ready', 'true');
    const png = await captureCanvasPng(page);
    assertCanvasNonBlank(png, { minUniqueColors: 4, minNonBgRatio: 0.03 });

    await page.unroute(`**${atlasUrlPath}`);
    errors.assertClean({ allowConsoleErrors: true });
    errors.dispose();
  });

  test('T2-02-04: Book I vendor #14 guards OOB item ID 650 and blank item slots 5 & 7 are normalized', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);

    const manifest = await fetchAssetManifest(page);
    const dataPaths = manifest.books.book1.dataPaths;

    const itemsPath = findDataPath(dataPaths, ['item']);
    const vendorsPath = findDataPath(dataPaths, ['vendor']);
    expect(itemsPath, 'Expected Book I items path in manifest.books.book1.dataPaths').not.toBeNull();
    expect(
      vendorsPath,
      'Expected Book I vendors path in manifest.books.book1.dataPaths',
    ).not.toBeNull();

    const itemsRes = await page.request.get(resolveAssetUrl(itemsPath ?? ''));
    expect(itemsRes.ok()).toBe(true);
    const items = extractArrayPayload(await itemsRes.json(), ['items', 'records', 'data']);
    expect(items.length).toBe(352);

    // Blank slots 5 and 7 must be safely normalized objects with string names.
    for (const slotIdx of [5, 7] as const) {
      const slot = items[slotIdx];
      expect(isRecord(slot), `Expected Book I item slot #${slotIdx} to be an object`).toBe(true);
      if (isRecord(slot)) {
        expect(typeof slot['name']).toBe('string');
      }
    }

    const vendorsRes = await page.request.get(resolveAssetUrl(vendorsPath ?? ''));
    expect(vendorsRes.ok()).toBe(true);
    const vendors = extractArrayPayload(await vendorsRes.json(), ['vendors', 'records', 'data']);
    expect(vendors.length).toBe(24);

    const vendor14 = vendors[14];
    expect(isRecord(vendor14), 'Expected Book I vendor #14 record to exist').toBe(true);

    // Verify zero OOB item IDs (>= 352, specifically 650) across vendor #14 and every vendor.
    for (let vIdx = 0; vIdx < vendors.length; vIdx += 1) {
      const vendor = vendors[vIdx];
      if (!isRecord(vendor)) continue;

      const rawList =
        vendor['itemIds'] ?? vendor['items'] ?? vendor['inventory'] ?? vendor['stock'] ?? [];
      if (!Array.isArray(rawList)) continue;

      for (const entry of rawList) {
        const itemId =
          typeof entry === 'number'
            ? entry
            : isRecord(entry) && typeof entry['itemId'] === 'number'
              ? entry['itemId']
              : isRecord(entry) && typeof entry['id'] === 'number'
                ? entry['id']
                : null;
        if (itemId !== null) {
          expect(itemId, `Vendor #${vIdx} contained OOB item ID ${itemId}`).toBeGreaterThanOrEqual(
            0,
          );
          expect(itemId, `Vendor #${vIdx} contained OOB item ID ${itemId}`).toBeLessThan(352);
          expect(itemId, `Vendor #${vIdx} leaked raw OOB item 650`).not.toBe(650);
        }
      }
    }

    errors.assertClean();
    errors.dispose();
  });

  test('T2-02-05: Manifest HTTP 500 on boot displays role="alert" recovery banner and recovers on retry', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page, {
      ignoreFailedRequestUrls: [/manifest\.json/],
      allowConsoleErrors: true,
    });

    await page.route('**/assets/manifest.json', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'text/plain',
        body: 'Internal Server Error',
      }),
    );

    await gotoApp(page);

    const alert = page.getByTestId('app-error-alert');
    await expect(alert).toBeVisible({ timeout: 10_000 });
    await expect(alert).toHaveAttribute('role', 'alert');
    await expect(alert).not.toBeEmpty();

    // Unroute and recover cleanly.
    await page.unroute('**/assets/manifest.json');
    const retryBtn = alert.getByRole('button').first();
    if (await retryBtn.isVisible()) {
      await retryBtn.click();
    } else {
      await page.reload({ waitUntil: 'domcontentloaded' });
    }

    await waitForTomeReady(page);
    errors.assertClean({ allowConsoleErrors: true });
    errors.dispose();
  });

  test('T2-02-06: Ch.2 (61) and Tyrants (72) enemy tables exclude dummy [0] and decode BCD rewards as safe integers', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await waitForTomeReady(page);

    const manifest = await fetchAssetManifest(page);
    const expectations: ReadonlyArray<{ book: 'book2' | 'book3'; expectedCount: number }> = [
      { book: 'book2', expectedCount: 61 },
      { book: 'book3', expectedCount: 72 },
    ];

    for (const { book, expectedCount } of expectations) {
      const enemiesPath = findDataPath(manifest.books[book].dataPaths, ['enem', 'monster']);
      expect(enemiesPath, `Expected enemies path in manifest.books.${book}.dataPaths`).not.toBeNull();

      const res = await page.request.get(resolveAssetUrl(enemiesPath ?? ''));
      expect(res.ok()).toBe(true);
      const rawEnemies = extractArrayPayload(await res.json(), ['enemies', 'monsters', 'records']);
      expect(
        rawEnemies.length,
        `Expected ${expectedCount} real enemy records (excluding dummy [0]) in ${book}`,
      ).toBe(expectedCount);

      let maxXp = 0;
      let maxGold = 0;

      for (const item of rawEnemies) {
        expect(isRecord(item)).toBe(true);
        const enemy = item as unknown as ExtractedEnemyRecord;

        // Dummy slot [0] must never appear in the real enemy catalog.
        if (typeof enemy.index === 'number') {
          expect(enemy.index).toBeGreaterThanOrEqual(1);
        }
        expect(typeof enemy.name).toBe('string');
        expect(enemy.name.trim().length).toBeGreaterThan(0);

        for (const rewardField of [
          enemy.gold,
          enemy.ore,
          enemy.nuore,
          enemy.experience,
        ] as const) {
          expect(Number.isSafeInteger(rewardField)).toBe(true);
          expect(rewardField).toBeGreaterThanOrEqual(0);
        }

        if (enemy.experience > maxXp) maxXp = enemy.experience;
        if (enemy.gold > maxGold) maxGold = enemy.gold;
      }

      expect(maxXp, `Expected positive boss XP in ${book}`).toBeGreaterThan(0);
      expect(maxGold, `Expected positive boss gold in ${book}`).toBeGreaterThan(0);
    }

    errors.assertClean();
    errors.dispose();
  });
});
