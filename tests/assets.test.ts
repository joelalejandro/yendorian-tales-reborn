import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import {
  ATLAS_CATEGORIES,
  CELL_KINDS,
  MUSIC_MOODS,
  ORE_TYPES,
  RAIL_SHAPES,
  type AssetManifest,
  type AtlasCategory,
  type AtlasFrame,
  type CellKind,
  type ExtractedEnemyRecord,
  type MusicMood,
} from '../src/engine/types';
import {
  decodeBook1RawCell,
  decodeEga6Bit,
} from '../tools/extract/book1-extractor';
import {
  synthesizeBook1VgaBuffers,
  type RgbTuple,
  type VgaPalette,
} from '../tools/extract/book1-vga-synthesizer';
import {
  ARCHIVE_SPECS,
  isIgnoredArchiveEntry,
  normalizeZipPath,
  resolveExtractOutputDir,
} from '../tools/extract/fetch-sources';
import {
  PNG_SIGNATURE,
  asciiCompare,
  readPngDimensions,
  sha256Buffer,
  toPosixRelPath,
  walkFilesSorted,
  type AtlasFramesDescriptor,
} from '../tools/extract/io-utils';
import {
  decodePackedBcd4BE,
  encodeWav8BitMono,
  scaleVga6Bit,
} from '../tools/extract/yendor23-extractor';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const ASSETS_DIR = path.join(REPO_ROOT, 'public/assets');
const MANIFEST_PATH = path.join(ASSETS_DIR, 'manifest.json');

const VALID_ATLAS_CATEGORIES: ReadonlySet<string> = new Set<AtlasCategory>(ATLAS_CATEGORIES);
const VALID_MUSIC_MOODS: ReadonlySet<string> = new Set<MusicMood>(MUSIC_MOODS);

function readAssetJson<T>(relPath: string): T {
  const full = path.join(ASSETS_DIR, relPath);
  return JSON.parse(fs.readFileSync(full, 'utf8')) as T;
}

function readAssetBuffer(relPath: string): Buffer {
  return fs.readFileSync(path.join(ASSETS_DIR, relPath));
}

const manifest: AssetManifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as AssetManifest;

describe('1. Manifest Schema, Ordering, Zero Orphans & SHA-256 Integrity', () => {
  it('conforms to AssetManifest v1 with deterministic epoch and exact book keys', () => {
    expect(fs.existsSync(MANIFEST_PATH)).toBe(true);
    expect(manifest.version).toBe(1);
    expect(manifest.generatedAt).toBe('1994-01-01T00:00:00.000Z');
    expect(Object.keys(manifest.books)).toEqual(['book1', 'book2', 'book3']);
  });

  it('registers every file on disk with strictly ASCII-sorted POSIX paths, exact bytes, and exact SHA-256 (zero orphans)', () => {
    const manifestKeys = Object.keys(manifest.files);
    expect(manifestKeys.length).toBeGreaterThan(300);

    const sortedKeys = [...manifestKeys].sort(asciiCompare);
    expect(manifestKeys).toEqual(sortedKeys);

    const diskPaths = walkFilesSorted(ASSETS_DIR)
      .map((abs) => toPosixRelPath(ASSETS_DIR, abs))
      .filter((rel) => rel !== 'manifest.json');
    expect(diskPaths).toEqual(manifestKeys);

    for (const relPath of manifestKeys) {
      const entry = manifest.files[relPath];
      expect(entry).toBeDefined();
      if (!entry) continue;
      expect(entry.path).toBe(relPath);
      expect(relPath.startsWith('/')).toBe(false);
      expect(relPath.includes('\\')).toBe(false);
      expect(relPath.includes('..')).toBe(false);

      const buf = readAssetBuffer(relPath);
      expect(entry.bytes).toBe(buf.length);
      expect(entry.bytes).toBeGreaterThan(0);
      expect(entry.sha256).toBe(sha256Buffer(buf));
    }
  });

  it('contains zero dangling references across books, maps, atlases, dataPaths, and audio catalogs', () => {
    const known = new Set(Object.keys(manifest.files));

    for (const bookId of ['book1', 'book2', 'book3'] as const) {
      const book = manifest.books[bookId];
      expect(known.has(book.palettesPath)).toBe(true);
      expect(book.maps.length).toBeGreaterThan(0);
      for (const m of book.maps) {
        expect(known.has(m.path)).toBe(true);
      }
      for (const ref of Object.values(book.atlases)) {
        expect(known.has(ref.imagePath)).toBe(true);
        expect(known.has(ref.framesPath)).toBe(true);
        expect(ref.framesPath.endsWith('.frames.json')).toBe(true);
      }
      for (const dataPath of Object.values(book.dataPaths)) {
        expect(known.has(dataPath)).toBe(true);
      }
    }

    for (const cmf of manifest.audio.cmf) {
      expect(known.has(cmf.path)).toBe(true);
      expect(manifest.files[cmf.path]?.sha256).toBe(cmf.sha256);
      expect(manifest.files[cmf.path]?.bytes).toBe(cmf.bytes);
    }

    for (const sfx of manifest.audio.sfx) {
      expect(known.has(sfx.path)).toBe(true);
      expect(manifest.files[sfx.path]?.sha256).toBe(sfx.sha256);
    }
  });
});

describe('2. Common Shared VGA Bundle (public/assets/common/vga/)', () => {
  it('stores verified shared 256-color master palette & sky cycle identical across Ch2 and Tyrants', () => {
    const commonPal = readAssetJson<{
      version: number;
      transparentIndex: number;
      colors: RgbTuple[];
      skyCyclePalette: RgbTuple[];
      raw6BitValidation: {
        ch2Pal0MatchesY3Pal0: boolean;
        ch2Pal2MatchesY3Pal2: boolean;
        minRawComponent: number;
        maxRawComponent: number;
      };
    }>('common/vga/vga-palette.json');

    const ch2Pals = readAssetJson<{ palettes: RgbTuple[][] }>('book2/palettes.json');
    const y3Pals = readAssetJson<{ palettes: RgbTuple[][] }>('book3/palettes.json');

    expect(commonPal.version).toBe(1);
    expect(commonPal.transparentIndex).toBe(255);
    expect(commonPal.colors).toHaveLength(256);
    expect(commonPal.skyCyclePalette).toHaveLength(256);
    expect(commonPal.raw6BitValidation.ch2Pal0MatchesY3Pal0).toBe(true);
    expect(commonPal.raw6BitValidation.ch2Pal2MatchesY3Pal2).toBe(true);
    expect(commonPal.raw6BitValidation.minRawComponent).toBeGreaterThanOrEqual(0);
    expect(commonPal.raw6BitValidation.maxRawComponent).toBeLessThanOrEqual(63);

    for (const rgb of commonPal.colors) {
      expect(rgb).toHaveLength(3);
      for (const ch of rgb) {
        expect(Number.isInteger(ch)).toBe(true);
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(255);
      }
    }

    expect(commonPal.colors).toEqual(ch2Pals.palettes[0]);
    expect(commonPal.colors).toEqual(y3Pals.palettes[0]);
    expect(commonPal.skyCyclePalette).toEqual(ch2Pals.palettes[2]);
    expect(commonPal.skyCyclePalette).toEqual(y3Pals.palettes[2]);
  });

  it('provides 576 8x8 HUD font glyphs with alpha keying and valid shared-index references', () => {
    const fontDesc = readAssetJson<AtlasFramesDescriptor>('common/vga/font-8x8.frames.json');
    expect(fontDesc.count).toBe(576);
    expect(fontDesc.frames).toHaveLength(576);
    expect(fontDesc.atlasWidth).toBeLessThanOrEqual(4096);
    expect(fontDesc.atlasHeight).toBeLessThanOrEqual(4096);
    for (const f of fontDesc.frames) {
      expect(f.w).toBe(8);
      expect(f.h).toBe(8);
      expect(f.category).toBe('glyph');
      expect(f.transparentIndex).toBe(255);
    }

    const fontPng = PNG.sync.read(readAssetBuffer('common/vga/font-8x8.png'));
    expect(fontPng.width).toBe(fontDesc.atlasWidth);
    expect(fontPng.height).toBe(fontDesc.atlasHeight);
    let transparentPx = 0;
    let opaquePx = 0;
    for (let i = 3; i < fontPng.data.length; i += 4) {
      if (fontPng.data[i] === 0) transparentPx += 1;
      else if (fontPng.data[i] === 255) opaquePx += 1;
    }
    expect(transparentPx).toBeGreaterThan(0);
    expect(opaquePx).toBeGreaterThan(0);

    const sharedIndex = readAssetJson<{
      palettePath: string;
      fontAtlas: { imagePath: string; framesPath: string };
      book1CustomVgaAtlas: { imagePath: string; framesPath: string };
      book1TerrainVgaAtlas: { imagePath: string; framesPath: string };
      railFrameIds: Record<string, string>;
      veinFrameIds: Record<string, string>;
    }>('common/vga/shared-index.json');

    expect(manifest.files[sharedIndex.palettePath]).toBeDefined();
    expect(manifest.files[sharedIndex.fontAtlas.imagePath]).toBeDefined();
    expect(manifest.files[sharedIndex.fontAtlas.framesPath]).toBeDefined();
    expect(manifest.files[sharedIndex.book1CustomVgaAtlas.imagePath]).toBeDefined();
    expect(manifest.files[sharedIndex.book1TerrainVgaAtlas.imagePath]).toBeDefined();

    const customFrames = readAssetJson<AtlasFramesDescriptor>(
      sharedIndex.book1CustomVgaAtlas.framesPath,
    );
    const customIds = new Set(customFrames.frames.map((f) => f.id));
    for (const shape of [...RAIL_SHAPES, 'broken']) {
      const id = sharedIndex.railFrameIds[shape];
      expect(id).toBeDefined();
      expect(customIds.has(id ?? '')).toBe(true);
    }
    for (const ore of [...ORE_TYPES, 'depleted']) {
      const id = sharedIndex.veinFrameIds[ore];
      expect(id).toBeDefined();
      expect(customIds.has(id ?? '')).toBe(true);
    }
  });
});

describe('3. Book I Extracted Maps, EGA Sheets & RPG Tables (public/assets/book1/)', () => {
  it('decodes WORLD, TOWN, and MINE 256x256 maps with 100% in-bounds tiles and verified DOS counts', () => {
    const book1 = manifest.books.book1;
    expect(book1.maps).toHaveLength(3);
    expect(book1.maps.map((m) => m.id)).toEqual(['book1:world', 'book1:town', 'book1:mine']);

    const tileLimits: Record<number, number> = { 2: 1040, 3: 960, 5: 720 };
    const expectedRaw: Record<string, { rawDoorCells: number; rawPortalCells: number }> = {
      'book1:world': { rawDoorCells: 34, rawPortalCells: 91 },
      'book1:town': { rawDoorCells: 483, rawPortalCells: 5064 },
      'book1:mine': { rawDoorCells: 178, rawPortalCells: 206 },
    };

    const totalKinds = Object.fromEntries(CELL_KINDS.map((k) => [k, 0])) as Record<CellKind, number>;

    for (const mapEntry of book1.maps) {
      expect(mapEntry.width).toBe(256);
      expect(mapEntry.height).toBe(256);
      const mapJson = readAssetJson<{
        binaryPath: string;
        kindCounts: Record<CellKind, number>;
        stats: {
          totalCells: number;
          rawDoorCells: number;
          rawPortalCells: number;
          railCells: number;
          brokenRailCells: number;
          veinCells: number;
        };
      }>(mapEntry.path);

      expect(mapJson.stats.totalCells).toBe(65536);
      expect(mapJson.stats.rawDoorCells).toBe(expectedRaw[mapEntry.id]?.rawDoorCells);
      expect(mapJson.stats.rawPortalCells).toBe(expectedRaw[mapEntry.id]?.rawPortalCells);

      const bin = readAssetBuffer(mapJson.binaryPath);
      expect(bin.length).toBe(393216);

      for (let i = 0; i < 65536; i++) {
        const raw = bin.readUInt32LE(i * 4);
        const sheet = raw & 0x0f;
        const tileId = (raw >>> 16) & 0x7ff;
        const limit = tileLimits[sheet];
        expect(limit).toBeDefined();
        expect(tileId).toBeLessThan(limit ?? 0);
      }

      for (const k of CELL_KINDS) {
        totalKinds[k] += mapJson.kindCounts[k] ?? 0;
      }
    }

    const requiredKinds: CellKind[] = [
      'grass',
      'forest',
      'mountain',
      'water',
      'road',
      'bridge',
      'town_wall',
      'town_floor',
      'counter',
      'bed',
      'sign',
      'mine_wall',
      'mine_floor',
      'rail_track',
      'rail_broken',
      'ore_vein',
      'nuore_vein',
      'door',
      'stairs',
      'portal',
      'chest',
    ];
    for (const k of requiredKinds) {
      expect(totalKinds[k]).toBeGreaterThan(0);
    }
  });

  it('decodes all 8,320 EGA tiles and caps FILE03.PAL at 12 valid BIOS EGA pages', () => {
    const pals = readAssetJson<{
      sheets: Record<
        string,
        {
          validPages: number;
          pages: Array<{ colors: RgbTuple[]; rawCodes: number[]; border: number }>;
        }
      >;
    }>('book1/palettes.json');

    const expectedPages: Record<string, number> = {
      file00: 19,
      file01: 18,
      file02: 13,
      file03: 12, // capped to strip DOS FAT slack in records 12..24!
      file04: 15,
      file05: 9,
      file06: 18,
    };

    let totalEgaFrames = 0;
    for (const [sheetKey, expPages] of Object.entries(expectedPages)) {
      const sheetPal = pals.sheets[sheetKey];
      expect(sheetPal).toBeDefined();
      expect(sheetPal?.validPages).toBe(expPages);
      expect(sheetPal?.pages).toHaveLength(expPages);
      for (const page of sheetPal?.pages ?? []) {
        for (const code of page.rawCodes) {
          expect(code).toBeGreaterThanOrEqual(0);
          expect(code).toBeLessThanOrEqual(63);
        }
      }

      const atlasRef = manifest.books.book1.atlases[sheetKey];
      expect(atlasRef).toBeDefined();
      const desc = readAssetJson<AtlasFramesDescriptor>(atlasRef?.framesPath ?? '');
      expect(desc.atlasWidth).toBe(1024);
      expect(desc.atlasHeight).toBeLessThanOrEqual(1536);
      expect(desc.count).toBe(expPages * 80);
      totalEgaFrames += desc.count;
    }

    expect(totalEgaFrames).toBe(8320);
    expect(pals.sheets.file02?.pages[0]?.colors[15]).toEqual([255, 255, 255]);
  });

  it('extracts exact 97 chests, 165 walkable portals, 352 items, 24 guarded vendors, 336 NPCs, and 59 monsters', () => {
    const chests = readAssetJson<{
      count: number;
      chests: Array<{
        id: number;
        layer: string;
        x: number;
        y: number;
        gold: number;
        items: Array<{ count: number; itemId: number }>;
      }>;
    }>('book1/chests.json');
    expect(chests.count).toBe(97);
    expect(chests.chests).toHaveLength(97);
    expect(chests.chests[0]?.layer).toBe('town');
    expect(chests.chests[0]?.x).toBe(230);
    expect(chests.chests[0]?.y).toBe(168);
    expect(chests.chests[0]?.gold).toBe(2500);
    expect(chests.chests[96]?.layer).toBe('mine');
    expect(chests.chests[96]?.x).toBe(84);
    expect(chests.chests[96]?.y).toBe(78);
    expect(chests.chests[96]?.items.some((s) => s.itemId === 318)).toBe(true);

    const portals = readAssetJson<{
      count: number;
      portals: Array<{ srcLayer: string; targetLayer: string; destWalkable: boolean }>;
    }>('book1/portals.json');
    expect(portals.count).toBe(165);
    expect(portals.portals).toHaveLength(165);
    expect(portals.portals.every((p) => p.destWalkable)).toBe(true);
    const pairCounts: Record<string, number> = {};
    for (const p of portals.portals) {
      const k = `${p.srcLayer}->${p.targetLayer}`;
      pairCounts[k] = (pairCounts[k] ?? 0) + 1;
    }
    expect(pairCounts).toEqual({
      'world->mine': 34,
      'mine->world': 34,
      'mine->mine': 22,
      'mine->town': 1,
      'world->town': 17,
      'town->world': 17,
      'town->town': 40,
    });

    const items = readAssetJson<{
      count: number;
      blankIds: number[];
      items: Array<{ id: number; name: string }>;
    }>('book1/items.json');
    expect(items.count).toBe(352);
    expect(items.blankIds).toEqual([5, 7]);
    expect(items.items[0]?.name).toBe('None');
    expect(items.items[1]?.name).toBe('Gold Coins');
    expect(items.items[318]?.name).toBe('Key of Mantov');
    expect(items.items[351]?.name).toBe('LAVA BEAST DROPPINGS');

    const vendors = readAssetJson<{
      count: number;
      vendors: Array<{ id: number; itemIds: number[]; invalidItemIds: number[] }>;
    }>('book1/vendors.json');
    expect(vendors.count).toBe(24);
    for (const v of vendors.vendors) {
      for (const id of v.itemIds) {
        expect(id).toBeGreaterThanOrEqual(0);
        expect(id).toBeLessThan(352);
      }
    }
    expect(vendors.vendors[14]?.invalidItemIds).toEqual([650]);

    const saveTemplate = readAssetJson<{
      party: { startMap: string; startX: number; startY: number };
      npcCount: number;
      npcs: Array<{ id: number }>;
    }>('book1/save-template.json');
    expect(saveTemplate.party.startMap).toBe('town');
    expect(saveTemplate.party.startX).toBe(36);
    expect(saveTemplate.party.startY).toBe(46);
    expect(saveTemplate.npcCount).toBe(336);
    expect(saveTemplate.npcs).toHaveLength(336);

    const monsters = readAssetJson<{
      count: number;
      monsters: Array<{ id: number; name: string; rawName: string }>;
    }>('book1/monsters.json');
    expect(monsters.count).toBe(59);
    expect(monsters.monsters[0]?.name).toBe('Ant');
    expect(monsters.monsters[58]?.name).toBe('Paltivar');
  });
});

describe('4. Book I Synthesized VGA Pixel Art (public/assets/book1/vga/)', () => {
  const commonPal = readAssetJson<{ colors: RgbTuple[] }>('common/vga/vga-palette.json').colors;
  const validPaletteRgbSet = new Set<string>(
    commonPal.slice(0, 255).map(([r, g, b]) => `${r},${g},${b}`),
  );

  it('packs 31 custom_vga frames and 8 terrain_vga frames with strict bounds, non-overlap, and exact IDs', () => {
    const customRef = manifest.books.book1.atlases.custom_vga;
    const terrainRef = manifest.books.book1.atlases.terrain_vga;
    expect(customRef).toBeDefined();
    expect(terrainRef).toBeDefined();

    const customDesc = readAssetJson<AtlasFramesDescriptor>(customRef?.framesPath ?? '');
    const terrainDesc = readAssetJson<AtlasFramesDescriptor>(terrainRef?.framesPath ?? '');

    expect(customDesc.atlasWidth).toBe(512);
    expect(customDesc.atlasHeight).toBe(256);
    expect(customDesc.count).toBe(31);
    expect(customDesc.frames).toHaveLength(31);

    expect(terrainDesc.atlasWidth).toBe(512);
    expect(terrainDesc.atlasHeight).toBe(64);
    expect(terrainDesc.count).toBe(8);
    expect(terrainDesc.frames).toHaveLength(8);

    const assertNoOverlap = (desc: AtlasFramesDescriptor): void => {
      for (let i = 0; i < desc.frames.length; i++) {
        const a = desc.frames[i];
        if (!a) continue;
        expect(a.x).toBeGreaterThanOrEqual(0);
        expect(a.y).toBeGreaterThanOrEqual(0);
        expect(a.x + a.w).toBeLessThanOrEqual(desc.atlasWidth);
        expect(a.y + a.h).toBeLessThanOrEqual(desc.atlasHeight);
        for (let j = i + 1; j < desc.frames.length; j++) {
          const b = desc.frames[j];
          if (!b) continue;
          const overlaps =
            a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
          expect(overlaps).toBe(false);
        }
      }
    };
    assertNoOverlap(customDesc);
    assertNoOverlap(terrainDesc);

    const byId = new Map<string, AtlasFrame>(customDesc.frames.map((f) => [f.id, f]));
    for (const shape of [...RAIL_SHAPES, 'broken']) {
      const f = byId.get(`rail_${shape}`);
      expect(f).toBeDefined();
      expect(f?.category).toBe('rail');
      expect(f?.w).toBe(64);
      expect(f?.h).toBe(64);
    }
    expect(byId.get('minecart_prop')).toMatchObject({ w: 64, h: 64, category: 'prop' });
    expect(byId.get('minecart_hud_rim')).toMatchObject({ w: 128, h: 64, category: 'prop' });
    for (const ore of [...ORE_TYPES, 'depleted']) {
      expect(byId.get(`vein_${ore}`)).toMatchObject({ w: 64, h: 64, category: 'vein' });
    }
    for (const sign of ['sign_shop', 'sign_inn', 'sign_tavern', 'sign_temple', 'sign_guild', 'sign_mine']) {
      expect(byId.get(sign)).toMatchObject({ w: 64, h: 64, category: 'prop' });
    }
    for (const prop of [
      'orb_of_zamora',
      'orb_pedestal',
      'paltivar_banner',
      'paltivar_brazier',
      'paltivar_arch',
    ]) {
      expect(byId.get(prop)).toMatchObject({ w: 64, h: 64, category: 'prop' });
    }

    const terrainCats = new Set(terrainDesc.frames.map((f) => f.category));
    expect(terrainCats.has('wall')).toBe(true);
    expect(terrainCats.has('floor')).toBe(true);
  });

  it('strictly quantizes every pixel to palette[0..254], enforces binary alpha, variance >= 6, and 39 unique frames', () => {
    const frameHashes = new Set<string>();

    const checkAtlas = (imagePath: string, framesPath: string): void => {
      const png = PNG.sync.read(readAssetBuffer(imagePath));
      const desc = readAssetJson<AtlasFramesDescriptor>(framesPath);

      for (const frame of desc.frames) {
        const frameColors = new Set<string>();
        const hash = crypto.createHash('sha256');
        let opaqueCount = 0;
        let transparentCount = 0;
        const total = frame.w * frame.h;

        for (let dy = 0; dy < frame.h; dy++) {
          for (let dx = 0; dx < frame.w; dx++) {
            const off = ((frame.y + dy) * png.width + (frame.x + dx)) * 4;
            const r = png.data[off] ?? 0;
            const g = png.data[off + 1] ?? 0;
            const b = png.data[off + 2] ?? 0;
            const a = png.data[off + 3] ?? 0;
            hash.update(Buffer.from([r, g, b, a]));
            expect(a === 0 || a === 255).toBe(true);
            if (a === 0) {
              transparentCount += 1;
            } else {
              opaqueCount += 1;
              const key = `${r},${g},${b}`;
              expect(validPaletteRgbSet.has(key)).toBe(true);
              frameColors.add(key);
            }
          }
        }

        if (frame.category === 'rail' || frame.category === 'prop') {
          expect(transparentCount / total).toBeGreaterThan(0.05);
          expect(opaqueCount / total).toBeGreaterThan(0.1);
        } else {
          expect(transparentCount).toBe(0);
          expect(opaqueCount).toBe(total);
        }

        expect(frameColors.size).toBeGreaterThanOrEqual(6);
        frameHashes.add(hash.digest('hex'));
      }
    };

    checkAtlas('book1/vga/custom-vga.png', 'book1/vga/custom-vga.frames.json');
    checkAtlas('book1/vga/terrain-vga.png', 'book1/vga/terrain-vga.frames.json');
    expect(frameHashes.size).toBe(39);
  });

  it('is 100% deterministic in memory and contains zero non-deterministic RNG/Date calls in source', () => {
    const pal: VgaPalette = commonPal;
    const runA = synthesizeBook1VgaBuffers(pal);
    const runB = synthesizeBook1VgaBuffers(pal);
    expect(runA).toHaveLength(2);
    expect(runB).toHaveLength(2);
    for (let i = 0; i < runA.length; i++) {
      const a = runA[i];
      const b = runB[i];
      expect(a && b).toBeTruthy();
      if (!a || !b) continue;
      expect(a.pngBuffer.equals(b.pngBuffer)).toBe(true);
      expect(a.frames).toEqual(b.frames);
    }

    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'tools/extract/book1-vga-synthesizer.ts'),
      'utf8',
    );
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(codeOnly).not.toMatch(/\bMath\.random\b/);
    expect(codeOnly).not.toMatch(/\bDate\.now\b/);
    expect(codeOnly).not.toMatch(/\bnew\s+Date\b/);
  });
});

describe('5. Chapter 2 Extracted World, Tables & VGA Atlases (public/assets/book2/)', () => {
  it('verifies 144x800 map, 120 blocks, 6 scaled palettes, 1,934 VGA images, and exact RPG tables', () => {
    const book2 = manifest.books.book2;
    expect(book2.maps).toHaveLength(1);
    expect(book2.maps[0]?.width).toBe(800);
    expect(book2.maps[0]?.height).toBe(144);

    const world = readAssetJson<{
      blockCount: number;
      gridBinPath: string;
      areas: string[];
      cellChangeCount: number;
      specialCellCount: number;
    }>('book2/maps/world.json');
    expect(world.blockCount).toBe(120);
    expect(readAssetBuffer(world.gridBinPath).length).toBe(460800);
    expect(world.areas).toHaveLength(70);
    expect(world.areas[0]).toBe('PORT HOPE');
    expect(world.cellChangeCount).toBe(280);
    expect(world.specialCellCount).toBe(3111);

    const pals = readAssetJson<{ count: number; palettes: RgbTuple[][] }>('book2/palettes.json');
    expect(pals.count).toBe(6);
    const maxRgb = Math.max(...pals.palettes.flatMap((p) => p.flatMap((c) => [...c])));
    expect(maxRgb).toBe(255);

    const screens = readAssetJson<{ count: number; width: number; height: number }>(
      'book2/screens/screens.json',
    );
    expect(screens.count).toBe(15);
    expect(screens.width).toBe(318);
    expect(screens.height).toBe(198);

    let atlasFramesTotal = 0;
    for (const ref of Object.values(book2.atlases)) {
      const desc = readAssetJson<AtlasFramesDescriptor>(ref.framesPath);
      expect(desc.atlasWidth).toBeLessThanOrEqual(4096);
      expect(desc.atlasHeight).toBeLessThanOrEqual(4096);
      atlasFramesTotal += desc.count;
    }
    expect(screens.count + atlasFramesTotal).toBe(1934);

    const enemies = readAssetJson<{ count: number; enemies: ExtractedEnemyRecord[] }>(
      'book2/data/enemies.json',
    );
    expect(enemies.count).toBe(61);
    expect(enemies.enemies[0]).toMatchObject({
      name: 'ALLIGATOR',
      health: 140,
      gold: 495,
      ore: 10,
      nuore: 5,
      experience: 1340,
      spriteCategory: 3,
      idleMode: 'loop',
    });
    expect(enemies.enemies[60]).toMatchObject({
      name: 'RED DRAGON',
      health: 10000,
      gold: 1000000,
      ore: 500,
      nuore: 500,
      experience: 1000000,
    });

    const spells = readAssetJson<{ count: number; spells: Array<{ name: string }> }>(
      'book2/data/spells.json',
    );
    expect(spells.count).toBe(105);
    expect(spells.spells[0]?.name).toBe('HEAL');

    const items = readAssetJson<{ count: number; items: Array<{ name: string }> }>(
      'book2/data/items.json',
    );
    expect(items.count).toBe(744);
    expect(items.items[743]?.name).toBe('SCROLL OF RESURRECTION');

    const chests = readAssetJson<{ count: number }>('book2/data/chests.json');
    expect(chests.count).toBe(600);

    const npcs = readAssetJson<{ count: number }>('book2/data/npcs.json');
    expect(npcs.count).toBe(150);

    const convos = readAssetJson<{ ruleStride: number; ruleCount: number; textLineCount: number }>(
      'book2/data/convos.json',
    );
    expect(convos.ruleStride).toBe(58);
    expect(convos.ruleCount).toBe(1001);
    expect(convos.textLineCount).toBe(4501);

    const tables = readAssetJson<{
      cellKindCount: number;
      objectKindCount: number;
      teleportCount: number;
      passwordCount: number;
    }>('book2/data/world-tables.json');
    expect(tables.cellKindCount).toBe(58);
    expect(tables.objectKindCount).toBe(68);
    expect(tables.teleportCount).toBe(187);
    expect(tables.passwordCount).toBe(20);
  });
});

describe('6. Tyrants of Thaine Extracted World, Tables, VGA Atlases & LOGO.PCX (public/assets/book3/)', () => {
  it('verifies 168x800 map, 140 blocks, 7 scaled palettes, 1,895 VGA images, LOGO.PCX, and exact RPG tables', () => {
    const book3 = manifest.books.book3;
    expect(book3.maps).toHaveLength(1);
    expect(book3.maps[0]?.width).toBe(800);
    expect(book3.maps[0]?.height).toBe(168);

    const world = readAssetJson<{
      blockCount: number;
      gridBinPath: string;
      areas: string[];
      hudAreas: Array<{ line1: string; line2: string }>;
      cellChangeCount: number;
      specialCellCount: number;
    }>('book3/maps/world.json');
    expect(world.blockCount).toBe(140);
    expect(readAssetBuffer(world.gridBinPath).length).toBe(537600);
    expect(world.areas).toHaveLength(38);
    expect(world.areas[1]).toBe('DWARVEN HOMELAND');
    expect(world.hudAreas).toHaveLength(38);
    expect(world.cellChangeCount).toBe(400);
    expect(world.specialCellCount).toBe(2597);

    const pals = readAssetJson<{ count: number; palettes: RgbTuple[][] }>('book3/palettes.json');
    expect(pals.count).toBe(7);
    const maxRgb = Math.max(...pals.palettes.flatMap((p) => p.flatMap((c) => [...c])));
    expect(maxRgb).toBe(255);

    const screens = readAssetJson<{ count: number; width: number; height: number }>(
      'book3/screens/screens.json',
    );
    expect(screens.count).toBe(23);
    expect(screens.width).toBe(318);
    expect(screens.height).toBe(198);

    let atlasFramesTotal = 0;
    for (const ref of Object.values(book3.atlases)) {
      const desc = readAssetJson<AtlasFramesDescriptor>(ref.framesPath);
      expect(desc.atlasWidth).toBeLessThanOrEqual(4096);
      expect(desc.atlasHeight).toBeLessThanOrEqual(4096);
      atlasFramesTotal += desc.count;
    }
    expect(screens.count + atlasFramesTotal).toBe(1895);

    // Verify decoded LOGO.PCX
    const logoPng = PNG.sync.read(readAssetBuffer('book3/screens/logo.png'));
    expect(logoPng.width).toBe(640);
    expect(logoPng.height).toBe(480);
    const logoColors = new Set<string>();
    for (let i = 0; i < logoPng.data.length; i += 4) {
      logoColors.add(`${logoPng.data[i]},${logoPng.data[i + 1]},${logoPng.data[i + 2]}`);
    }
    expect(logoColors.size).toBeGreaterThanOrEqual(16);

    const enemies = readAssetJson<{ count: number; enemies: ExtractedEnemyRecord[] }>(
      'book3/data/enemies.json',
    );
    expect(enemies.count).toBe(72);
    expect(enemies.enemies[0]).toMatchObject({
      name: 'WASP',
      health: 9,
      gold: 30,
      ore: 3,
      nuore: 0,
      experience: 15,
      spriteCategory: 3,
      idleMode: 'pingPong',
    });
    expect(enemies.enemies.find((e) => e.name === 'FUNGUS')?.immobile).toBe(true);
    expect(enemies.enemies.find((e) => e.name === 'GHOST')?.translucent).toBe(true);
    expect(enemies.enemies[71]).toMatchObject({
      name: 'PURPLE',
      subtitle: 'DRAGON',
      health: 305,
      gold: 3700,
      ore: 45,
      nuore: 0,
      experience: 4000,
    });

    const spells = readAssetJson<{ count: number; spells: Array<{ name: string }> }>(
      'book3/data/spells.json',
    );
    expect(spells.count).toBe(107);
    expect(spells.spells[0]?.name).toBe('HEAL');
    expect(spells.spells[106]?.name).toBe('TURBULENT ATMOSPHERE');

    const items = readAssetJson<{ count: number; items: Array<{ name: string }> }>(
      'book3/data/items.json',
    );
    expect(items.count).toBe(631);
    expect(items.items[630]?.name).toBe('ORB OF ZAMORA');

    const chests = readAssetJson<{ count: number }>('book3/data/chests.json');
    expect(chests.count).toBe(1000);

    const npcs = readAssetJson<{ count: number }>('book3/data/npcs.json');
    expect(npcs.count).toBe(141);

    const convos = readAssetJson<{ ruleStride: number; ruleCount: number; textLineCount: number }>(
      'book3/data/convos.json',
    );
    expect(convos.ruleStride).toBe(60);
    expect(convos.ruleCount).toBe(1073);
    expect(convos.textLineCount).toBe(4090);

    const tables = readAssetJson<{
      cellKindCount: number;
      objectKindCount: number;
      teleportCount: number;
      passwordCount: number;
    }>('book3/data/world-tables.json');
    expect(tables.cellKindCount).toBe(63);
    expect(tables.objectKindCount).toBe(137);
    expect(tables.teleportCount).toBe(139);
    expect(tables.passwordCount).toBe(35);
  });
});

describe('7. Audio Catalog: .CMF OPL2 Music & .VOC->.WAV Digitized SFX', () => {
  it('validates all 45 CMF v1.1 tracks (21 book2 + 24 book3) and full 7-mood coverage in both books', () => {
    expect(manifest.audio.cmf).toHaveLength(45);
    const ch2Tracks = manifest.audio.cmf.filter((c) => c.book === 'book2');
    const y3Tracks = manifest.audio.cmf.filter((c) => c.book === 'book3');
    expect(ch2Tracks).toHaveLength(21);
    expect(y3Tracks).toHaveLength(24);

    const ch2Moods = new Set<string>();
    const y3Moods = new Set<string>();

    for (const entry of manifest.audio.cmf) {
      expect(entry.mood).toBeDefined();
      expect(VALID_MUSIC_MOODS.has(entry.mood ?? '')).toBe(true);
      if (entry.book === 'book2') ch2Moods.add(entry.mood ?? '');
      else y3Moods.add(entry.mood ?? '');

      const buf = readAssetBuffer(entry.path);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('CTMF');
      expect(buf.readUInt8(4)).toBe(1); // minor
      expect(buf.readUInt8(5)).toBe(1); // major
      const instOff = buf.readUInt16LE(6);
      const musicOff = buf.readUInt16LE(8);
      const tpq = buf.readUInt16LE(10);
      const tps = buf.readUInt16LE(12);
      expect(instOff).toBeLessThan(musicOff);
      expect(musicOff).toBeLessThan(buf.length);
      expect(tpq).toBeGreaterThan(0);
      expect(tps).toBeGreaterThan(0);
    }

    for (const mood of MUSIC_MOODS) {
      expect(ch2Moods.has(mood)).toBe(true);
      expect(y3Moods.has(mood)).toBe(true);
    }
  });

  it('validates all 221 RIFF WAVE PCM SFX clips (80 book2 + 141 book3) with non-silent dynamic range', () => {
    expect(manifest.audio.sfx).toHaveLength(221);
    expect(manifest.audio.sfx.filter((s) => s.book === 'book2')).toHaveLength(80);
    expect(manifest.audio.sfx.filter((s) => s.book === 'book3')).toHaveLength(141);

    for (const entry of manifest.audio.sfx) {
      const buf = readAssetBuffer(entry.path);
      expect(buf.length).toBeGreaterThan(44);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(buf.subarray(8, 12).toString('ascii')).toBe('WAVE');
      expect(buf.subarray(12, 16).toString('ascii')).toBe('fmt ');
      expect(buf.readUInt16LE(20)).toBe(1); // PCM
      expect(buf.readUInt16LE(22)).toBe(1); // mono
      expect(buf.readUInt32LE(24)).toBe(entry.sampleRate);
      expect(entry.sampleRate).toBeGreaterThanOrEqual(4000);
      expect(entry.sampleRate).toBeLessThanOrEqual(44100);
      expect(buf.readUInt16LE(34)).toBe(8); // 8-bit unsigned
      expect(buf.subarray(36, 40).toString('ascii')).toBe('data');
      const dataSize = buf.readUInt32LE(40);
      expect(dataSize).toBe(buf.length - 44);
      expect(entry.durationMs).toBeGreaterThan(0);

      let minS = 255;
      let maxS = 0;
      for (let i = 44; i < buf.length; i++) {
        const s = buf.readUInt8(i);
        if (s < minS) minS = s;
        if (s > maxS) maxS = s;
      }
      expect(maxS - minS).toBeGreaterThan(0);
    }
  });
});

describe('8. PNG Structural Integrity, Alpha Keying & Frame Descriptor Compliance', () => {
  it('verifies PNG signature & IHDR dimensions for every PNG in manifest.files', () => {
    const pngEntries = Object.values(manifest.files).filter((f) => f.path.endsWith('.png'));
    expect(pngEntries.length).toBeGreaterThan(60);

    for (const entry of pngEntries) {
      const buf = readAssetBuffer(entry.path);
      expect(buf.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
      const dims = readPngDimensions(buf);
      expect(entry.width).toBe(dims.width);
      expect(entry.height).toBe(dims.height);
      expect(dims.width).toBeGreaterThan(0);
      expect(dims.height).toBeGreaterThan(0);
    }
  });

  it('verifies every .frames.json schema and representative alpha/variance invariants across all 3 books', () => {
    const frameFiles = Object.keys(manifest.files).filter((p) => p.endsWith('.frames.json'));
    expect(frameFiles.length).toBeGreaterThanOrEqual(28);

    for (const fPath of frameFiles) {
      const desc = readAssetJson<AtlasFramesDescriptor>(fPath);
      expect(desc.count).toBe(desc.frames.length);
      expect(desc.count).toBeGreaterThan(0);
      for (const frame of desc.frames) {
        expect(VALID_ATLAS_CATEGORIES.has(frame.category)).toBe(true);
        expect(frame.w).toBeGreaterThan(0);
        expect(frame.h).toBeGreaterThan(0);
        expect(frame.x + frame.w).toBeLessThanOrEqual(desc.atlasWidth);
        expect(frame.y + frame.h).toBeLessThanOrEqual(desc.atlasHeight);
      }
    }

    // Monster & portrait atlases MUST have both transparent (alpha 0) and opaque (alpha 255) pixels
    for (const alphaPath of [
      'book2/atlases/cat2_monsters_narrow.png',
      'book2/atlases/cat7_portraits.png',
      'book3/atlases/cat3_monsters_wide.png',
      'book3/atlases/cat7_portraits.png',
    ]) {
      const png = PNG.sync.read(readAssetBuffer(alphaPath));
      let t = 0;
      let o = 0;
      for (let i = 3; i < png.data.length; i += 4) {
        if (png.data[i] === 0) t += 1;
        else if (png.data[i] === 255) o += 1;
      }
      expect(t).toBeGreaterThan(0);
      expect(o).toBeGreaterThan(0);
    }

    // Floor & ceiling/sky atlases MUST remain 100% opaque (index 255 = white sky clouds, NOT transparent)
    for (const opaquePath of [
      'book2/atlases/cat4_floors.png',
      'book2/atlases/cat5_ceilings.png',
      'book3/atlases/cat4_floors.png',
      'book3/atlases/cat5_ceilings.png',
    ]) {
      const png = PNG.sync.read(readAssetBuffer(opaquePath));
      let hasTransparent = false;
      for (let i = 3; i < png.data.length; i += 4) {
        if (png.data[i] !== 255) {
          hasTransparent = true;
          break;
        }
      }
      expect(hasTransparent).toBe(false);
    }

    // Fullscreen cat[0] overlay cutouts MUST be transparent, while normal paintings MUST be opaque
    for (const overlayPath of [
      'book2/screens/screen_08.png',
      'book3/screens/screen_12.png',
      'book3/screens/screen_15.png',
    ]) {
      const png = PNG.sync.read(readAssetBuffer(overlayPath));
      let t = 0;
      let o = 0;
      for (let i = 3; i < png.data.length; i += 4) {
        if (png.data[i] === 0) t += 1;
        else if (png.data[i] === 255) o += 1;
      }
      expect(t).toBeGreaterThan(0);
      expect(o).toBeGreaterThan(0);
    }

    for (const opaqueScreenPath of ['book2/screens/screen_00.png', 'book3/screens/screen_00.png']) {
      const png = PNG.sync.read(readAssetBuffer(opaqueScreenPath));
      for (let i = 3; i < png.data.length; i += 4) {
        expect(png.data[i]).toBe(255);
      }
    }

    // Wall & cutscene PNGs have rich color variance (>= 8 unique RGB colors)
    for (const richPath of [
      'book2/atlases/cat1_walls.png',
      'book2/screens/screen_00.png',
      'book3/atlases/cat1_walls.png',
      'book3/screens/screen_00.png',
      'book1/atlases/file02.png',
    ]) {
      const png = PNG.sync.read(readAssetBuffer(richPath));
      const colors = new Set<string>();
      for (let i = 0; i < png.data.length; i += 4) {
        if (png.data[i + 3] === 255) {
          colors.add(`${png.data[i]},${png.data[i + 1]},${png.data[i + 2]}`);
          if (colors.size >= 16) break;
        }
      }
      expect(colors.size).toBeGreaterThanOrEqual(8);
    }
  });
});

describe('9. Pure Extractor & Source Fetcher Helpers', () => {
  it('enforces ignored DOS SFX installers, case-insensitive path normalization, and verified archive SHA-256 specs', () => {
    expect(ARCHIVE_SPECS.book1.expectedSha256).toBe(
      'b7bdb92a0720054774faeae179e295a3d8b08da158e28eba020546994bba1569',
    );
    expect(ARCHIVE_SPECS.book2.expectedSha256).toBe(
      '48115fbb5974fa92effaf2b49e7a099f3093522e64953c908291fe2f7c9f27a7',
    );
    expect(ARCHIVE_SPECS.book3.expectedSha256).toBe(
      '07f064a5ff19eb844c16e34fd47cadf394296636c169337f0b3760c078fbd04c',
    );

    expect(isIgnoredArchiveEntry('yendor2.zip')).toBe(true);
    expect(isIgnoredArchiveEntry('yendor2/yendor2.exe')).toBe(true);
    expect(isIgnoredArchiveEntry('yendor3/Yendor3-full.exe')).toBe(true);
    expect(isIgnoredArchiveEntry('yendor3/REGISTER.EXE')).toBe(false);
    expect(normalizeZipPath('./yendor2\\Sw.exe')).toBe('yendor2/sw.exe');

    const resolved = resolveExtractOutputDir(['--out', '/tmp/custom-out'], {}, '/repo');
    expect(resolved).toBe('/tmp/custom-out');
  });

  it('decodes Book I EGA 6-bit rgbRGB colors, u32LE cell bitfields, 6-bit VGA DAC, packed BCD, and RIFF WAV headers accurately', () => {
    expect(decodeEga6Bit(0)).toEqual([0, 0, 0]);
    expect(decodeEga6Bit(63)).toEqual([255, 255, 255]);

    // Verify Book I cell bitfield layout: sheet=3, playerFlags=0x8 (impassable), tile=510, door=1, portal=1, enemyImpass=1
    const raw = (3 | (0x8 << 4) | (510 << 16) | (1 << 27) | (1 << 30) | (1 << 31)) >>> 0;
    const cell = decodeBook1RawCell(raw, 'rail_track');
    expect(cell.sheet).toBe(3);
    expect(cell.playerFlags).toBe(0x8);
    expect(cell.passable).toBe(false);
    expect(cell.tileId).toBe(510);
    expect(cell.enemyImpass).toBe(true);
    expect(cell.door).toBe(true);
    expect(cell.portal).toBe(true);

    expect(scaleVga6Bit(0)).toBe(0);
    expect(scaleVga6Bit(63)).toBe(255);
    expect(() => scaleVga6Bit(64)).toThrow();

    // 0x01 0x00 0x00 0x00 -> 1,000,000 in 4-byte big-endian packed BCD
    expect(decodePackedBcd4BE(Buffer.from([0x01, 0x00, 0x00, 0x00]), 0)).toBe(1_000_000);
    expect(decodePackedBcd4BE(Buffer.from([0x00, 0x00, 0x13, 0x40]), 0)).toBe(1340);
    expect(() => decodePackedBcd4BE(Buffer.from([0x0a, 0x00, 0x00, 0x00]), 0)).toThrow();

    const wav = encodeWav8BitMono(new Uint8Array([120, 128, 136, 128]), 11025);
    expect(wav.length).toBe(48);
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.readUInt32LE(24)).toBe(11025);
    expect(wav.readUInt32LE(40)).toBe(4);
  });
});
