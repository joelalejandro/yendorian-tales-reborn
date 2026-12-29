import { expect, test, type Page } from '@playwright/test';
import type { ExtractedEnemyRecord } from '../../../src/engine/types';
import {
  attachErrorCollectors,
  fetchAssetManifest,
  findPassableCorridorInAssetMap,
  gotoApp,
  launchBookFromTome,
  resolveAssetUrl,
  sha256Hex,
  teleportViaInspector,
  waitForTomeReady,
} from '../helpers/app';
import { clearBrowserStorage } from '../helpers/storage';
import {
  assertCanvasNonBlank,
  captureCanvasPng,
  computeImageDiffRatio,
  countUniqueColors,
  decodePng,
  FULL_CANVAS_CROP,
  waitForAnimationFrames,
} from '../helpers/webgl';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractCollection(payload: unknown, keys: readonly string[]): unknown[] {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (isRecord(payload)) {
    for (const key of keys) {
      const candidate = payload[key];
      if (Array.isArray(candidate)) {
        return candidate;
      }
    }
  }
  return [];
}

async function fetchJsonAsset(page: Page, assetPath: string): Promise<unknown> {
  const res = await page.request.get(resolveAssetUrl(assetPath));
  expect(res.status(), `Expected HTTP 200 for ${assetPath}`).toBe(200);
  return res.json();
}

async function fetchBinaryAsset(page: Page, assetPath: string): Promise<Buffer> {
  const res = await page.request.get(resolveAssetUrl(assetPath));
  expect(res.status(), `Expected HTTP 200 for ${assetPath}`).toBe(200);
  return res.body();
}

function assertPngMagic(buf: Buffer, label: string): void {
  expect(buf.byteLength, `Expected non-empty PNG for ${label}`).toBeGreaterThan(8);
  for (let i = 0; i < PNG_MAGIC.length; i += 1) {
    expect(buf[i], `Invalid PNG magic byte ${i} for ${label}`).toBe(PNG_MAGIC[i]);
  }
}

async function countMapCells(page: Page, mapPayload: unknown): Promise<number> {
  if (!isRecord(mapPayload)) {
    return 0;
  }
  const cells = mapPayload['cells'] ?? mapPayload['grid'] ?? mapPayload['rawCells'] ?? mapPayload['raw'];
  if (Array.isArray(cells)) {
    if (cells.length > 0 && Array.isArray(cells[0])) {
      return (cells as unknown[][]).reduce((sum, row) => sum + row.length, 0);
    }
    return cells.length;
  }
  const kinds = mapPayload['kinds'] ?? mapPayload['semanticKinds'];
  if (Array.isArray(kinds)) {
    return kinds.length;
  }
  const binaryPath = typeof mapPayload['binaryPath'] === 'string' ? mapPayload['binaryPath'] : null;
  if (binaryPath) {
    const binBuf = await fetchBinaryAsset(page, binaryPath);
    const stats = isRecord(mapPayload['stats']) ? mapPayload['stats'] : null;
    const totalCells =
      stats && typeof stats['totalCells'] === 'number'
        ? stats['totalCells']
        : typeof mapPayload['width'] === 'number' && typeof mapPayload['height'] === 'number'
          ? mapPayload['width'] * mapPayload['height']
          : 0;
    if (totalCells > 0 && binBuf.byteLength >= totalCells * 4) {
      return totalCells;
    }
  }
  return 0;
}

test.describe('Tier 1 — Area A02: Static Assets, Manifest & Cross-Book Data Integrity', () => {
  test('T1-02-01: manifest.json schema & 3-book catalog completeness', async ({ page }) => {
    const manifest = await fetchAssetManifest(page);

    expect(manifest.version).toBe(1);
    expect(typeof manifest.generatedAt).toBe('string');
    expect(manifest.generatedAt.length).toBeGreaterThan(0);

    for (const bookId of ['book1', 'book2', 'book3'] as const) {
      const book = manifest.books[bookId];
      expect(book, `Expected manifest entry for ${bookId}`).toBeDefined();
      expect(book.title.length).toBeGreaterThan(0);
      expect(book.maps.length).toBeGreaterThanOrEqual(1);
      expect(book.palettesPath.length).toBeGreaterThan(0);
      expect(Object.keys(book.atlases).length).toBeGreaterThan(0);
      expect(Object.keys(book.dataPaths).length).toBeGreaterThan(0);
    }

    expect(manifest.audio.cmf.length).toBe(45);
    expect(manifest.audio.sfx.length).toBe(221);
    expect(Object.keys(manifest.files).length).toBeGreaterThan(50);
  });

  test('T1-02-02: Book I WORLD, TOWN, MINE 256x256 maps load and render distinctly', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await gotoApp(page);
    await clearBrowserStorage(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForTomeReady(page);

    const manifest = await fetchAssetManifest(page);
    const book1Maps = manifest.books.book1.maps;
    const expectedLayers = ['world', 'town', 'mine'] as const;

    for (const layer of expectedLayers) {
      const mapEntry = book1Maps.find(
        (m) => m.layer === layer || m.id === `book1:${layer}` || m.id === layer,
      );
      expect(mapEntry, `Expected Book I ${layer} map in manifest`).toBeDefined();
      expect(mapEntry?.width).toBe(256);
      expect(mapEntry?.height).toBe(256);

      const mapJson = await fetchJsonAsset(page, mapEntry?.path ?? '');
      expect(await countMapCells(page, mapJson), `Expected 65,536 cells in Book I ${layer}`).toBe(
        65_536,
      );
    }

    await launchBookFromTome(page, 'book1');
    await waitForAnimationFrames(page, 3);
    const worldPng = await captureCanvasPng(page);
    assertCanvasNonBlank(worldPng, { minUniqueColors: 12 });

    const townEntry = book1Maps.find((m) => m.layer === 'town' || m.id.endsWith(':town'));
    const mineEntry = book1Maps.find((m) => m.layer === 'mine' || m.id.endsWith(':mine'));
    const townId = townEntry?.id ?? 'book1:town';
    const mineId = mineEntry?.id ?? 'book1:mine';

    const townSpot = await findPassableCorridorInAssetMap(page, 'book1', townId, 2);
    expect(townSpot, 'Expected a passable corridor in Book I town').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: townId,
      x: townSpot?.startX ?? 16,
      y: townSpot?.startY ?? 16,
      facing: townSpot?.facing ?? 0,
    });
    const townPng = await captureCanvasPng(page);
    assertCanvasNonBlank(townPng, { minUniqueColors: 8 });

    const mineSpot = await findPassableCorridorInAssetMap(page, 'book1', mineId, 2);
    expect(mineSpot, 'Expected a passable corridor in Book I mine').not.toBeNull();
    await teleportViaInspector(page, {
      book: 'book1',
      mapId: mineId,
      x: mineSpot?.startX ?? 16,
      y: mineSpot?.startY ?? 16,
      facing: mineSpot?.facing ?? 0,
    });
    const minePng = await captureCanvasPng(page);
    assertCanvasNonBlank(minePng, { minUniqueColors: 4, minStdDev: 1.0 });

    expect(computeImageDiffRatio(worldPng, townPng)).toBeGreaterThan(0.05);
    expect(computeImageDiffRatio(worldPng, minePng)).toBeGreaterThan(0.05);

    errors.assertClean();
    errors.dispose();
  });

  test('T1-02-03: Book I EGA sheets & palettes decode cleanly without FILE03.PAL slack garbage', async ({
    page,
  }) => {
    const manifest = await fetchAssetManifest(page);
    const book1 = manifest.books.book1;

    const palettesPayload = await fetchJsonAsset(page, book1.palettesPath);
    const paletteRecords = extractCollection(palettesPayload, [
      'palettes',
      'sheets',
      'files',
      'records',
    ]);
    const sheetMap = isRecord(palettesPayload)
      ? ((palettesPayload['sheets'] ??
          palettesPayload['files'] ??
          palettesPayload['palettes'] ??
          palettesPayload) as Record<string, unknown>)
      : null;

    expect(
      paletteRecords.length > 0 || (sheetMap !== null && Object.keys(sheetMap).length > 0),
    ).toBe(true);

    // Unconditionally verify FILE03.PAL slack cap (<= 12 records for sheet 3)
    let file03Count: number | null = null;
    if (sheetMap) {
      const sheet3 =
        sheetMap['FILE03.PAL'] ??
        sheetMap['file03'] ??
        sheetMap['sheet3'] ??
        sheetMap['3'] ??
        paletteRecords[3];
      if (Array.isArray(sheet3)) {
        file03Count = sheet3.length;
      } else if (isRecord(sheet3)) {
        const sub = extractCollection(sheet3, ['pages', 'records', 'palettes', 'entries']);
        if (sub.length > 0) {
          file03Count = sub.length;
        } else if (typeof sheet3['validPages'] === 'number') {
          file03Count = sheet3['validPages'];
        }
      }
    }
    expect(file03Count, 'Expected FILE03.PAL record count in Book I palettes').not.toBeNull();
    expect(file03Count ?? 0).toBeGreaterThan(0);
    expect(file03Count ?? 999).toBeLessThanOrEqual(12);

    // Unconditionally verify total Book I EGA tiles across FILE00.16..FILE06.16 == 8,320
    const atlasEntries = Object.entries(book1.atlases);
    expect(atlasEntries.length).toBeGreaterThan(0);

    const egaAtlasEntries = atlasEntries.filter(([name]) => /^file0[0-6]$/i.test(name));
    expect(egaAtlasEntries, 'Expected 7 EGA sheet atlases (file00..file06)').toHaveLength(7);

    let totalBook1EgaTiles = 0;
    for (const [atlasName, ref] of egaAtlasEntries) {
      const framesJson = await fetchJsonAsset(page, ref.framesPath);
      const frames = extractCollection(framesJson, ['frames', 'entries']);
      const countVal =
        frames.length > 0
          ? frames.length
          : isRecord(framesJson) && typeof framesJson['count'] === 'number'
            ? framesJson['count']
            : 0;
      expect(countVal, `Expected positive EGA tile count for ${atlasName}`).toBeGreaterThan(0);
      totalBook1EgaTiles += countVal;
    }
    expect(
      totalBook1EgaTiles,
      'Expected exact 8,320 Book I EGA tiles across FILE00.16..FILE06.16',
    ).toBe(8_320);

    // Verify Book I atlas PNGs decode with valid PNG magic and > 4 unique colors
    for (const [atlasName, ref] of atlasEntries.slice(0, 4)) {
      const pngBytes = await fetchBinaryAsset(page, ref.imagePath);
      assertPngMagic(pngBytes, `book1:${atlasName}`);
      const decoded = decodePng(pngBytes);
      expect(decoded.width).toBeGreaterThan(0);
      expect(decoded.height).toBeGreaterThan(0);
      expect(countUniqueColors(pngBytes, { region: FULL_CANVAS_CROP })).toBeGreaterThan(4);
    }
  });

  test('T1-02-04: Book I chests (97 incl. Key of Mantov), items (352), vendors (24 w/ OOB 650 guard), portals & NPCs', async ({
    page,
  }) => {
    const manifest = await fetchAssetManifest(page);
    const dataPaths = manifest.books.book1.dataPaths;

    const findPath = (pattern: RegExp): string => {
      const match = Object.entries(dataPaths).find(([k, v]) => pattern.test(k) || pattern.test(v));
      expect(match, `Expected Book I dataPath matching ${pattern}`).toBeDefined();
      return match?.[1] ?? '';
    };

    const itemsPayload = await fetchJsonAsset(page, findPath(/item/i));
    const items = extractCollection(itemsPayload, ['items', 'records', 'entries']);
    expect(items).toHaveLength(352);

    const chestsPayload = await fetchJsonAsset(page, findPath(/chest/i));
    const chests = extractCollection(chestsPayload, ['chests', 'records', 'entries']);
    expect(chests).toHaveLength(97);
    const chest96 = chests[96];
    const chest96Raw = JSON.stringify(chest96);
    const chest96ResolvedNames: string[] = [];
    if (isRecord(chest96)) {
      const chestItems = extractCollection(chest96, ['items', 'itemIds', 'contents']);
      for (const ci of chestItems) {
        const itemId =
          typeof ci === 'number'
            ? ci
            : isRecord(ci) && typeof ci['itemId'] === 'number'
              ? ci['itemId']
              : isRecord(ci) && typeof ci['id'] === 'number'
                ? ci['id']
                : -1;
        const itemRec = itemId >= 0 ? items[itemId] : undefined;
        if (isRecord(itemRec) && typeof itemRec['name'] === 'string') {
          chest96ResolvedNames.push(itemRec['name']);
        }
      }
    }
    expect(
      `${chest96Raw} ${chest96ResolvedNames.join(' ')}`,
      'Expected chest #96 to contain Key of Mantov',
    ).toMatch(/Key of Mantov/i);

    const vendorsPayload = await fetchJsonAsset(page, findPath(/vendor|shop/i));
    const vendors = extractCollection(vendorsPayload, ['vendors', 'shops', 'records', 'entries']);
    expect(vendors).toHaveLength(24);

    for (const vendor of vendors) {
      if (!isRecord(vendor)) continue;
      const itemIds = extractCollection(vendor, ['itemIds', 'items', 'inventory', 'stock']);
      for (const rawItem of itemIds) {
        const id =
          typeof rawItem === 'number'
            ? rawItem
            : isRecord(rawItem) && typeof rawItem['itemId'] === 'number'
              ? rawItem['itemId']
              : isRecord(rawItem) && typeof rawItem['id'] === 'number'
                ? rawItem['id']
                : -1;
        if (id >= 0) {
          expect(id, `Vendor item ID ${id} must be guarded < 352 (no OOB 650)`).toBeLessThan(352);
        }
      }
    }

    // Unconditionally assert Book I portals dataPath exists and resolves in-bounds
    const portalsEntry = Object.entries(dataPaths).find(
      ([k, v]) => /portal/i.test(k) || /portal/i.test(v),
    );
    expect(portalsEntry, 'Expected Book I portals dataPath in manifest').toBeDefined();
    if (!portalsEntry) return;

    const portalsPayload = await fetchJsonAsset(page, portalsEntry[1]);
    const portals = extractCollection(portalsPayload, ['portals', 'records', 'entries']);
    expect(portals.length).toBeGreaterThan(0);
    for (const portal of portals) {
      if (!isRecord(portal)) continue;
      for (const coordKey of ['x', 'y', 'srcX', 'srcY', 'targetX', 'targetY', 'dstX', 'dstY']) {
        const val = portal[coordKey];
        if (typeof val === 'number') {
          expect(val).toBeGreaterThanOrEqual(0);
          expect(val).toBeLessThan(256);
        }
      }
    }

    const npcsPayload = await fetchJsonAsset(page, findPath(/npc|savetemplate|save-template/i));
    const npcs = extractCollection(npcsPayload, ['npcs', 'records', 'entries']);
    expect(npcs.length).toBeGreaterThan(0);
  });

  test('T1-02-05: Ch.2 & Tyrants 256-color VGA atlases, 318x198 paintings, 576 glyphs & 640x480 LOGO.PCX', async ({
    page,
  }) => {
    const manifest = await fetchAssetManifest(page);

    const checkBookVga = async (
      bookId: 'book2' | 'book3',
      expectedPalettes: number,
      expectedPaintings: number,
      expectedTotalImages: number,
    ): Promise<void> => {
      const book = manifest.books[bookId];
      const palJson = await fetchJsonAsset(page, book.palettesPath);
      const palettes = extractCollection(palJson, ['palettes', 'entries']);
      expect(palettes).toHaveLength(expectedPalettes);

      const firstPal = palettes[0];
      const firstColors = Array.isArray(firstPal)
        ? firstPal
        : isRecord(firstPal)
          ? extractCollection(firstPal, ['colors', 'rgb', 'entries'])
          : [];
      expect(firstColors.length).toBe(256);

      // Collect all frames across this book's atlases
      let paintingCount = 0;
      let glyphCount = 0;
      let atlasFrameTotal = 0;
      for (const [atlasKey, ref] of Object.entries(book.atlases)) {
        const framesJson = await fetchJsonAsset(page, ref.framesPath);
        const frames = extractCollection(framesJson, ['frames', 'entries']);
        atlasFrameTotal += frames.length;
        for (const frame of frames) {
          if (!isRecord(frame)) continue;
          const w = typeof frame['w'] === 'number' ? frame['w'] : 0;
          const h = typeof frame['h'] === 'number' ? frame['h'] : 0;
          const cat = typeof frame['category'] === 'string' ? frame['category'] : atlasKey;
          if (w === 318 && h === 198) {
            paintingCount += 1;
          }
          if (w === 8 && h === 8 && /glyph|font/i.test(cat)) {
            glyphCount += 1;
          }
        }
      }

      // Check standalone screens catalog / manifest PNGs when paintings are emitted outside atlases
      let standaloneScreenCount = 0;
      if (paintingCount === 0) {
        const screensPath = book.dataPaths['screens'];
        if (typeof screensPath === 'string' && screensPath.length > 0) {
          const screensJson = await fetchJsonAsset(page, screensPath);
          const screens = extractCollection(screensJson, ['screens', 'entries', 'paintings']);
          for (const screen of screens) {
            if (!isRecord(screen)) continue;
            const w = typeof screen['width'] === 'number' ? screen['width'] : 0;
            const h = typeof screen['height'] === 'number' ? screen['height'] : 0;
            if (w === 318 && h === 198) {
              standaloneScreenCount += 1;
            }
          }
        }
        if (standaloneScreenCount === 0) {
          const paintingFiles = Object.values(manifest.files).filter(
            (f) => f.path.includes(bookId) && f.width === 318 && f.height === 198,
          );
          standaloneScreenCount = paintingFiles.length;
        }
        paintingCount = standaloneScreenCount;
      }

      const totalVgaImages = atlasFrameTotal + standaloneScreenCount;
      expect(paintingCount, `Expected ${expectedPaintings} 318x198 paintings for ${bookId}`).toBe(
        expectedPaintings,
      );
      expect(glyphCount, `Expected 576 8x8 glyphs for ${bookId}`).toBe(576);
      expect(
        totalVgaImages,
        `Expected exact ${expectedTotalImages} total extracted VGA images for ${bookId}`,
      ).toBe(expectedTotalImages);
    };

    await checkBookVga('book2', 6, 15, 1_934);
    await checkBookVga('book3', 7, 23, 1_895);

    // Verify Tyrants LOGO.PCX decoded PNG at 640x480
    const logoEntry = Object.values(manifest.files).find(
      (f) => /logo/i.test(f.path) && f.path.endsWith('.png'),
    );
    expect(logoEntry, 'Expected Tyrants LOGO.PCX PNG entry in manifest.files').toBeDefined();
    const logoBuf = await fetchBinaryAsset(page, logoEntry?.path ?? '');
    assertPngMagic(logoBuf, 'book3:logo');
    const logoDecoded = decodePng(logoBuf);
    expect(logoDecoded.width).toBe(640);
    expect(logoDecoded.height).toBe(480);
  });

  test('T1-02-06: Ch.2 & Tyrants world grids and decoded BCD RPG tables', async ({ page }) => {
    const manifest = await fetchAssetManifest(page);

    const verifyBookTables = async (
      bookId: 'book2' | 'book3',
      expected: {
        width: number;
        height: number;
        blocks: number;
        enemies: number;
        spells: number;
        items: number;
        chests: number;
        npcs: number;
      },
    ): Promise<void> => {
      const book = manifest.books[bookId];
      const mapEntry = book.maps[0];
      expect(mapEntry).toBeDefined();
      if (!mapEntry) return;
      expect([mapEntry.width, mapEntry.height].sort((a, b) => a - b)).toEqual(
        [expected.width, expected.height].sort((a, b) => a - b),
      );

      // Unconditionally verify map block count (Ch.2 = 120 blocks, Tyrants = 140 blocks)
      const mapJson = await fetchJsonAsset(page, mapEntry.path);
      let blockCount: number | null = null;
      if (isRecord(mapJson)) {
        if (Array.isArray(mapJson['blocks'])) {
          blockCount = mapJson['blocks'].length;
        } else if (typeof mapJson['blockCount'] === 'number') {
          blockCount = mapJson['blockCount'];
        }
      }
      if (blockCount === null) {
        const blocksEntry = Object.entries(book.dataPaths).find(
          ([k, v]) => /block/i.test(k) || /block/i.test(v),
        );
        if (blocksEntry) {
          const blocksPayload = await fetchJsonAsset(page, blocksEntry[1]);
          blockCount = extractCollection(blocksPayload, ['blocks', 'records', 'entries']).length;
        }
      }
      expect(blockCount, `Expected ${expected.blocks} map blocks for ${bookId}`).toBe(
        expected.blocks,
      );

      const findPath = (pattern: RegExp): string => {
        const entry = Object.entries(book.dataPaths).find(
          ([k, v]) => pattern.test(k) || pattern.test(v),
        );
        expect(entry, `Expected ${bookId} dataPath matching ${pattern}`).toBeDefined();
        return entry?.[1] ?? '';
      };

      const enemiesPayload = await fetchJsonAsset(page, findPath(/enem|monster/i));
      const enemies = extractCollection(enemiesPayload, [
        'enemies',
        'monsters',
        'records',
      ]) as ExtractedEnemyRecord[];
      expect(enemies).toHaveLength(expected.enemies);
      for (const enemy of enemies) {
        expect(Number.isSafeInteger(enemy.gold) && enemy.gold >= 0).toBe(true);
        expect(Number.isSafeInteger(enemy.ore) && enemy.ore >= 0).toBe(true);
        expect(Number.isSafeInteger(enemy.nuore) && enemy.nuore >= 0).toBe(true);
        expect(Number.isSafeInteger(enemy.experience) && enemy.experience >= 0).toBe(true);
      }

      const spells = extractCollection(
        await fetchJsonAsset(page, findPath(/spell/i)),
        ['spells', 'records'],
      );
      expect(spells).toHaveLength(expected.spells);

      const items = extractCollection(
        await fetchJsonAsset(page, findPath(/item/i)),
        ['items', 'records'],
      );
      expect(items).toHaveLength(expected.items);

      const chests = extractCollection(
        await fetchJsonAsset(page, findPath(/chest/i)),
        ['chests', 'records'],
      );
      expect(chests).toHaveLength(expected.chests);

      const npcs = extractCollection(
        await fetchJsonAsset(page, findPath(/npc/i)),
        ['npcs', 'records'],
      );
      expect(npcs).toHaveLength(expected.npcs);
    };

    await verifyBookTables('book2', {
      width: 144,
      height: 800,
      blocks: 120,
      enemies: 61,
      spells: 105,
      items: 744,
      chests: 600,
      npcs: 150,
    });

    await verifyBookTables('book3', {
      width: 168,
      height: 800,
      blocks: 140,
      enemies: 72,
      spells: 107,
      items: 631,
      chests: 1000,
      npcs: 141,
    });
  });

  test('T1-02-07: .CMF OPL2 music archive completeness (45 tracks) & CTMF v1.1 magic', async ({
    page,
  }) => {
    const manifest = await fetchAssetManifest(page);
    const cmfTracks = manifest.audio.cmf;

    const book2Tracks = cmfTracks.filter((t) => t.book === 'book2');
    const book3Tracks = cmfTracks.filter((t) => t.book === 'book3');

    expect(book2Tracks).toHaveLength(21);
    expect(book3Tracks).toHaveLength(24);
    expect(cmfTracks).toHaveLength(45);

    const sample = [...book2Tracks.slice(0, 3), ...book3Tracks.slice(0, 3)];
    for (const track of sample) {
      const buf = await fetchBinaryAsset(page, track.path);
      expect(buf.byteLength).toBe(track.bytes);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('CTMF');
      // CMF v1.1 header: versionMinor at offset 4, versionMajor at offset 5
      expect(buf[4]).toBe(1);
      expect(buf[5]).toBe(1);
    }
  });

  test('T1-02-08: .VOC->.WAV digitized SFX archive completeness (221 clips) & RIFF WAVE PCM', async ({
    page,
  }) => {
    const manifest = await fetchAssetManifest(page);
    const sfxClips = manifest.audio.sfx;

    const book2Clips = sfxClips.filter((s) => s.book === 'book2');
    const book3Clips = sfxClips.filter((s) => s.book === 'book3');

    expect(book2Clips).toHaveLength(80);
    expect(book3Clips).toHaveLength(141);
    expect(sfxClips).toHaveLength(221);

    const sample = [...book2Clips.slice(0, 3), ...book3Clips.slice(0, 3)];
    for (const clip of sample) {
      expect(clip.sampleRate).toBeGreaterThan(0);
      expect(clip.durationMs).toBeGreaterThan(0);
      const buf = await fetchBinaryAsset(page, clip.path);
      expect(buf.byteLength).toBeGreaterThan(44);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(buf.subarray(8, 12).toString('ascii')).toBe('WAVE');
    }
  });

  test('T1-02-09: Book I synthesized VGA pixel-art props (rails, minecart, 7 ores + Nuore veins)', async ({
    page,
  }) => {
    const manifest = await fetchAssetManifest(page);
    const book1Atlases = manifest.books.book1.atlases;

    const allFrameIds: string[] = [];
    let maxColors = 0;

    for (const [atlasKey, ref] of Object.entries(book1Atlases)) {
      const framesPayload = await fetchJsonAsset(page, ref.framesPath);
      const frames = extractCollection(framesPayload, ['frames', 'entries']);
      for (const frame of frames) {
        if (isRecord(frame) && typeof frame['id'] === 'string') {
          allFrameIds.push(frame['id'].toLowerCase());
        }
      }

      if (/prop|rail|vein|synth|vga/i.test(atlasKey) || /prop|rail|vein|synth/i.test(ref.imagePath)) {
        const pngBuf = await fetchBinaryAsset(page, ref.imagePath);
        assertPngMagic(pngBuf, `book1:${atlasKey}`);
        const unique = countUniqueColors(pngBuf, { region: FULL_CANVAS_CROP });
        if (unique > maxColors) {
          maxColors = unique;
        }
      }
    }

    const joined = allFrameIds.join(' ');
    const requiredTokens = [
      'straight',
      'curve',
      'junction',
      'end',
      'broken',
      'cart',
      'lead',
      'iron',
      'copper',
      'nickel',
      'silver',
      'gold',
      'platinum',
      'nuore',
      'sign',
      'orb',
    ];

    for (const token of requiredTokens) {
      expect(joined, `Expected synthesized Book I frame IDs to contain "${token}"`).toContain(
        token,
      );
    }
    expect(maxColors).toBeGreaterThanOrEqual(16);
  });

  test('T1-02-10: Manifest SHA-256 & byte-size integrity verification across all asset families', async ({
    page,
  }) => {
    const manifest = await fetchAssetManifest(page);
    const entries = Object.values(manifest.files);
    expect(entries.length).toBeGreaterThan(50);

    const familyPredicates: ReadonlyArray<{
      readonly label: string;
      readonly match: (path: string) => boolean;
    }> = [
      { label: 'book1', match: (p) => p.includes('book1/') },
      { label: 'book2', match: (p) => p.includes('book2/') },
      { label: 'book3', match: (p) => p.includes('book3/') },
      { label: 'audio/cmf', match: (p) => p.endsWith('.cmf') },
      { label: 'audio/sfx', match: (p) => p.endsWith('.wav') },
      { label: 'vga/png', match: (p) => p.endsWith('.png') },
    ];

    const sampled = new Map<string, (typeof entries)[number]>();
    for (const fam of familyPredicates) {
      const found = entries.filter((e) => fam.match(e.path)).slice(0, 2);
      expect(found.length, `Expected manifest.files entries for family ${fam.label}`).toBeGreaterThan(
        0,
      );
      for (const item of found) {
        sampled.set(item.path, item);
      }
    }

    for (const entry of sampled.values()) {
      const buf = await fetchBinaryAsset(page, entry.path);
      expect(buf.byteLength, `Byte-size mismatch for ${entry.path}`).toBe(entry.bytes);
      expect(sha256Hex(buf), `SHA-256 mismatch for ${entry.path}`).toBe(entry.sha256);
    }
  });
});
