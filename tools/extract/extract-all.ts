/**
 * Offline Deterministic DOS Asset Extraction Pipeline Orchestrator (`npm run extract`).
 *
 * Usage:
 *   tsx tools/extract/extract-all.ts [--out <dir>] [--cache <dir>] [--help]
 *
 * Environment overrides:
 *   YENDOR_EXTRACT_OUT  Target output directory (default: <repoRoot>/public/assets)
 *   YENDOR_CACHE_DIR    Archive cache directory (default: <repoRoot>/.cache/dos-orig)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import {
  MUSIC_MOODS,
  type AssetFileEntry,
  type AssetManifest,
  type AtlasFrame,
  type BookManifest,
  type CmfManifestEntry,
  type MusicMood,
  type SfxManifestEntry,
} from '../../src/engine/types.js';
import { extractBook1 } from './book1-extractor.js';
import { writeBook1VgaAssets } from './book1-vga-synthesizer.js';
import {
  ensureAllSourceArchives,
  resolveCacheDir,
  resolveExtractOutputDir,
} from './fetch-sources.js';
import {
  asciiCompare,
  readPngDimensions,
  sha256Buffer,
  toPosixRelPath,
  walkFilesSorted,
  writeCanonicalJson,
  writeDeterministicPng,
  type AtlasFramesDescriptor,
  type VgaPalette,
} from './io-utils.js';
import { extractYendor23 } from './yendor23-extractor.js';

export const DETERMINISTIC_MANIFEST_EPOCH = '1994-01-01T00:00:00.000Z' as const;

/** Deterministic MusicMood table for Chapter 2 (21 CMF tracks; covers all 7 MUSIC_MOODS). */
export const BOOK2_CMF_MOODS: readonly MusicMood[] = [
  'title', // 00 (5357 B) - Main Title / Port Hope opening (shared w/ Y3[0])
  'shop', // 01 (2821 B) - Shop / Indoor theme (shared w/ Y3[5])
  'mine', // 02 (1399 B) - Blackwing Mine / Forefather's Mine / Mine of Defense
  'town', // 03 (7728 B) - Town theme (shared w/ Y3[2] Athaneum)
  'overworld', // 04 (3842 B) - Lost Isles of Yendor / Yendor-Port Hope overworld
  'mine', // 05 (4231 B) - Blackwing Mine / Cave of Mystery / Sewers
  'combat', // 06 (8740 B) - Pariah Mausoleum / intense dungeon battle (shared w/ Y3[18])
  'town', // 07 ( 715 B) - Numagik / Elf Challenge
  'cutscene', // 08 (12174 B) - Longest orchestral cutscene / narrative theme
  'mine', // 09 (5019 B) - Mine of Power / Numagik Dungeon
  'combat', // 10 (6370 B) - Ancient Ruins / Dragonkeep
  'town', // 11 (1316 B) - Port Hope / Human Challenge
  'cutscene', // 12 (6683 B) - Secondary narrative / ending cutscene
  'town', // 13 (8186 B) - Pariah / Gnome Challenge
  'town', // 14 (6957 B) - Stony Peak / Halfling Challenge
  'overworld', // 15 (4720 B) - Thaine Overworld (shared w/ Y3[22])
  'combat', // 16 (7347 B) - Quartz Fortress / Boss Citadel (shared w/ Y3[11])
  'overworld', // 17 (2527 B) - Safari wilderness
  'shop', // 18 ( 139 B) - Short fanfare / shop sting
  'combat', // 19 (8337 B) - Battle theme
  'overworld', // 20 (5156 B) - Island exploration (shared w/ Y3[12] Delia's Island)
];

/** Deterministic MusicMood table for Tyrants of Thaine (24 CMF tracks; covers all 7 MUSIC_MOODS). */
export const BOOK3_CMF_MOODS: readonly MusicMood[] = [
  'title', // 00 (5357 B) - Main Title (shared w/ Ch2[0])
  'title', // 01 (6942 B) - Tyrants alternate title/prologue
  'town', // 02 (7728 B) - Athaneum (shared w/ Ch2[3])
  'overworld', // 03 (5636 B) - Kingdom of Yendor
  'overworld', // 04 (8738 B) - Thaine Overworld
  'shop', // 05 (2821 B) - Castle of Bariag / Merchant hall (shared w/ Ch2[1])
  'mine', // 06 (3842 B) - Copper Mine / Iron Mine / Cave of Ice
  'mine', // 07 (1246 B) - Gold Mine / Nuore Mine / Elfin Sewer
  'combat', // 08 (5373 B) - Battle theme
  'shop', // 09 (2648 B) - Tavern / Stronghold trade
  'shop', // 10 (1188 B) - Market / Guild hall
  'combat', // 11 (7347 B) - Boss Fortress (shared w/ Ch2[16])
  'overworld', // 12 (5156 B) - Delia's Island / Keep (shared w/ Ch2[20])
  'cutscene', // 13 (10918 B) - Intro / Story cutscene
  'mine', // 14 (10661 B) - Labyrinth / Tower of Obversia
  'town', // 15 (5938 B) - Dwarven Homeland
  'mine', // 16 (6963 B) - Cave of Fire / Deep Dwarven mines
  'town', // 17 (1104 B) - The Holy Order
  'combat', // 18 (8740 B) - Plane of Souls (shared w/ Ch2[6])
  'town', // 19 (4231 B) - Elfin City / Vishan's Stronghold
  'combat', // 20 (4578 B) - Castle of Slator
  'cutscene', // 21 (19938 B) - Castle of Euron / Grand Finale epic
  'overworld', // 22 (4720 B) - Thaine wilds (shared w/ Ch2[15])
  'cutscene', // 23 (2606 B) - Quartz Chamber epilogue
];

export interface ExtractAllOptions {
  outDir?: string;
  cacheDir?: string;
  silent?: boolean;
}

export interface ExtractAllSummary {
  outDir: string;
  manifestPath: string;
  manifestSha256: string;
  totalFiles: number;
  totalBytes: number;
  manifest: AssetManifest;
}

function arraysEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function writeCommonVgaBundle(
  outDir: string,
  palette0: VgaPalette,
  palette2: VgaPalette,
  ch2RawPal0: Uint8Array,
  y3RawPal0: Uint8Array,
  ch2RawPal2: Uint8Array,
  y3RawPal2: Uint8Array,
  font8x8Blobs: readonly Buffer[],
): void {
  const pal0Equal = arraysEqualBytes(ch2RawPal0, y3RawPal0);
  const pal2Equal = arraysEqualBytes(ch2RawPal2, y3RawPal2);
  if (!pal0Equal || !pal2Equal) {
    throw new Error(
      `Shared VGA palette verification failed: pal0Equal=${pal0Equal}, pal2Equal=${pal2Equal}`,
    );
  }

  let minRawComponent = 255;
  let maxRawComponent = 0;
  for (let i = 0; i < ch2RawPal0.length; i++) {
    const v = ch2RawPal0[i] ?? 0;
    if (v < minRawComponent) minRawComponent = v;
    if (v > maxRawComponent) maxRawComponent = v;
  }

  // 1. public/assets/common/vga/vga-palette.json
  writeCanonicalJson(path.join(outDir, 'common/vga/vga-palette.json'), {
    version: 1,
    source: 'WORLD.DAT:palette[0]',
    transparentIndex: 255,
    colors: palette0,
    skyCyclePalette: palette2,
    raw6BitValidation: {
      ch2Pal0MatchesY3Pal0: pal0Equal,
      ch2Pal2MatchesY3Pal2: pal2Equal,
      minRawComponent,
      maxRawComponent,
      dacBits: 6,
    },
    ramps: {
      grayscale: [0, 15],
      violet: [16, 31],
      slateStone: [32, 47],
      caveRock: [48, 63],
      oakWood: [64, 79],
      crimson: [80, 95],
      ironstone: [96, 111],
      copperFlame: [112, 127],
      gold: [128, 143],
      olive: [144, 159],
      forest: [160, 175],
      tealSteel: [176, 191],
      sapphire: [192, 207],
      shimmerAccents: [208, 223],
      cyanIce: [224, 254],
    },
  });

  // 2. public/assets/common/vga/font-8x8.png + font-8x8.frames.json (576 × 8×8 packed in 32×18 = 256×144)
  if (font8x8Blobs.length !== 576) {
    throw new Error(`Expected 576 8x8 font glyphs, got ${font8x8Blobs.length}`);
  }
  const cols = 32;
  const rows = 18;
  const atlasWidth = cols * 8; // 256
  const atlasHeight = rows * 8; // 144
  const fontPng = new PNG({ width: atlasWidth, height: atlasHeight });
  fontPng.data.fill(0);

  const fontFrames: AtlasFrame[] = [];
  for (let i = 0; i < font8x8Blobs.length; i++) {
    const blob = font8x8Blobs[i];
    if (!blob || blob.length !== 64) {
      throw new Error(`Invalid 8x8 glyph blob at index ${i}`);
    }
    const dstX = (i % cols) * 8;
    const dstY = Math.floor(i / cols) * 8;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const px = blob.readUInt8(y * 8 + x);
        const outOff = ((dstY + y) * atlasWidth + (dstX + x)) * 4;
        if (px === 255) {
          fontPng.data[outOff] = 0;
          fontPng.data[outOff + 1] = 0;
          fontPng.data[outOff + 2] = 0;
          fontPng.data[outOff + 3] = 0;
        } else {
          const rgb = palette0[px] ?? ([0, 0, 0] as const);
          fontPng.data[outOff] = rgb[0];
          fontPng.data[outOff + 1] = rgb[1];
          fontPng.data[outOff + 2] = rgb[2];
          fontPng.data[outOff + 3] = 255;
        }
      }
    }
    fontFrames.push({
      id: `glyph_${String(i).padStart(3, '0')}`,
      x: dstX,
      y: dstY,
      w: 8,
      h: 8,
      category: 'glyph',
      transparentIndex: 255,
    });
  }

  writeDeterministicPng(path.join(outDir, 'common/vga/font-8x8.png'), fontPng);
  const fontDescriptor: AtlasFramesDescriptor = {
    atlasWidth,
    atlasHeight,
    count: fontFrames.length,
    tileWidth: 8,
    tileHeight: 8,
    frames: fontFrames,
  };
  writeCanonicalJson(path.join(outDir, 'common/vga/font-8x8.frames.json'), fontDescriptor);

  // 3. public/assets/common/vga/shared-index.json
  writeCanonicalJson(path.join(outDir, 'common/vga/shared-index.json'), {
    version: 1,
    palettePath: 'common/vga/vga-palette.json',
    fontAtlas: {
      imagePath: 'common/vga/font-8x8.png',
      framesPath: 'common/vga/font-8x8.frames.json',
    },
    book1CustomVgaAtlas: {
      imagePath: 'book1/vga/custom-vga.png',
      framesPath: 'book1/vga/custom-vga.frames.json',
    },
    book1TerrainVgaAtlas: {
      imagePath: 'book1/vga/terrain-vga.png',
      framesPath: 'book1/vga/terrain-vga.frames.json',
    },
    sharedWallSourceBook: 'book2',
    sharedMonsterSourceBook: 'book2',
    sharedAtlasRefs: {
      book2Walls: {
        imagePath: 'book2/atlases/cat1_walls.png',
        framesPath: 'book2/atlases/cat1_walls.frames.json',
      },
      book2Floors: {
        imagePath: 'book2/atlases/cat4_floors.png',
        framesPath: 'book2/atlases/cat4_floors.frames.json',
      },
      book2Ceilings: {
        imagePath: 'book2/atlases/cat5_ceilings.png',
        framesPath: 'book2/atlases/cat5_ceilings.frames.json',
      },
      book2MonstersNarrow: {
        imagePath: 'book2/atlases/cat2_monsters_narrow.png',
        framesPath: 'book2/atlases/cat2_monsters_narrow.frames.json',
      },
      book2MonstersWide: {
        imagePath: 'book2/atlases/cat3_monsters_wide.png',
        framesPath: 'book2/atlases/cat3_monsters_wide.frames.json',
      },
    },
    railFrameIds: {
      straight_ns: 'rail_straight_ns',
      straight_ew: 'rail_straight_ew',
      curve_ne: 'rail_curve_ne',
      curve_nw: 'rail_curve_nw',
      curve_se: 'rail_curve_se',
      curve_sw: 'rail_curve_sw',
      junction: 'rail_junction',
      end: 'rail_end',
      broken: 'rail_broken',
    },
    veinFrameIds: {
      lead: 'vein_lead',
      iron: 'vein_iron',
      copper: 'vein_copper',
      nickel: 'vein_nickel',
      silver: 'vein_silver',
      gold: 'vein_gold',
      platinum: 'vein_platinum',
      nuore: 'vein_nuore',
      depleted: 'vein_depleted',
    },
    signFrameIds: {
      shop: 'sign_shop',
      inn: 'sign_inn',
      tavern: 'sign_tavern',
      temple: 'sign_temple',
      guild: 'sign_guild',
      mine: 'sign_mine',
    },
    sanctumFrameIds: {
      orbOfZamora: 'orb_of_zamora',
      orbPedestal: 'orb_pedestal',
      paltivarBanner: 'paltivar_banner',
      paltivarBrazier: 'paltivar_brazier',
      paltivarArch: 'paltivar_arch',
    },
    terrainFrameIds: {
      mine_wall: 'book1_wall_mine_rock',
      mine_floor: 'book1_floor_mine_stone',
      town_wall: 'book1_wall_town_timber',
      town_floor: 'book1_floor_town_cobble',
      mountain: 'book1_wall_mountain_cliff',
      grass: 'book1_floor_grass',
      road: 'book1_floor_road',
      water: 'book1_floor_water',
    },
  });
}

function assignMoodsAndSortCmf(
  ch2Cmf: readonly CmfManifestEntry[],
  y3Cmf: readonly CmfManifestEntry[],
): CmfManifestEntry[] {
  const tag = (entries: readonly CmfManifestEntry[], table: readonly MusicMood[]): CmfManifestEntry[] => {
    if (entries.length !== table.length) {
      throw new Error(`CMF mood table length mismatch: ${entries.length} !== ${table.length}`);
    }
    const moodsSeen = new Set<MusicMood>();
    const tagged = entries.map((entry, idx) => {
      const mood = table[idx];
      if (!mood) throw new Error(`Missing mood for CMF index ${idx}`);
      moodsSeen.add(mood);
      return { ...entry, mood };
    });
    for (const mood of MUSIC_MOODS) {
      if (!moodsSeen.has(mood)) {
        throw new Error(`CMF mood table missing required mood "${mood}"`);
      }
    }
    return tagged;
  };

  return [...tag(ch2Cmf, BOOK2_CMF_MOODS), ...tag(y3Cmf, BOOK3_CMF_MOODS)].sort(
    (a, b) => asciiCompare(a.book, b.book) || a.index - b.index,
  );
}

function indexAllOutputFiles(outDir: string): Record<string, AssetFileEntry> {
  const files: Record<string, AssetFileEntry> = {};
  const absPaths = walkFilesSorted(outDir);

  for (const absPath of absPaths) {
    const relPath = toPosixRelPath(outDir, absPath);
    if (relPath === 'manifest.json') continue;
    const buf = fs.readFileSync(absPath);
    const entry: AssetFileEntry = {
      path: relPath,
      sha256: sha256Buffer(buf),
      bytes: buf.length,
    };

    if (relPath.endsWith('.png')) {
      const { width, height } = readPngDimensions(buf);
      entry.width = width;
      entry.height = height;
    } else if (relPath.endsWith('.json')) {
      const parsed: unknown = JSON.parse(buf.toString('utf8'));
      if (Array.isArray(parsed)) {
        entry.count = parsed.length;
      } else if (
        parsed !== null &&
        typeof parsed === 'object' &&
        'count' in parsed &&
        typeof (parsed as { count: unknown }).count === 'number'
      ) {
        entry.count = (parsed as { count: number }).count;
      }
    }

    files[relPath] = entry;
  }

  return files;
}

function assertZeroDanglingReferences(manifest: AssetManifest): void {
  const known = new Set(Object.keys(manifest.files));
  const check = (p: string, ctx: string): void => {
    if (!known.has(p)) {
      throw new Error(`Dangling manifest reference in ${ctx}: "${p}" not in manifest.files`);
    }
  };

  for (const bookId of ['book1', 'book2', 'book3'] as const) {
    const b: BookManifest = manifest.books[bookId];
    check(b.palettesPath, `${bookId}.palettesPath`);
    for (const m of b.maps) {
      check(m.path, `${bookId}.maps[${m.id}]`);
    }
    for (const [atlasKey, ref] of Object.entries(b.atlases)) {
      check(ref.imagePath, `${bookId}.atlases[${atlasKey}].imagePath`);
      check(ref.framesPath, `${bookId}.atlases[${atlasKey}].framesPath`);
    }
    for (const [dataKey, dataPath] of Object.entries(b.dataPaths)) {
      check(dataPath, `${bookId}.dataPaths[${dataKey}]`);
    }
  }
  for (const cmf of manifest.audio.cmf) {
    check(cmf.path, `audio.cmf[${cmf.id}]`);
  }
  for (const sfx of manifest.audio.sfx) {
    check(sfx.path, `audio.sfx[${sfx.id}]`);
  }
}

/** Runs the full deterministic offline DOS extraction pipeline into `outDir`. */
export async function extractAll(opts: ExtractAllOptions = {}): Promise<ExtractAllSummary> {
  const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
  const outDir = path.resolve(opts.outDir ?? resolveExtractOutputDir(process.argv.slice(2), process.env, repoRoot));
  const cacheDir = path.resolve(opts.cacheDir ?? resolveCacheDir(process.argv.slice(2), process.env, repoRoot));

  // Safety guard before cleaning target output directory
  const normalizedRoot = path.resolve(repoRoot);
  if (
    outDir === '/' ||
    outDir === normalizedRoot ||
    outDir === path.dirname(normalizedRoot)
  ) {
    throw new Error(`Refusing to clean unsafe extraction output directory: ${outDir}`);
  }

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  // 1. Resolve & verify source DOS ZIP archives
  const archives = await ensureAllSourceArchives({ cacheDir });

  // 2. Extract Chapter 2 & Tyrants (provides shared 256-color palette[0] & 8x8 HUD font)
  const book2Res = extractYendor23('book2', archives.book2.path, outDir);
  const book3Res = extractYendor23('book3', archives.book3.path, outDir);

  // 3. Emit shared common/vga/ bundle
  writeCommonVgaBundle(
    outDir,
    book2Res.palette0,
    book2Res.palette2,
    book2Res.rawPal0,
    book3Res.rawPal0,
    book2Res.rawPal2,
    book3Res.rawPal2,
    book2Res.font8x8Blobs,
  );

  // 4. Extract Book I + synthesize Book I deterministic 256-color VGA atlases
  const book1Res = extractBook1(archives.book1.path, outDir);
  const book1VgaRefs = writeBook1VgaAssets(book2Res.palette0, outDir);
  const book1Manifest: BookManifest = {
    ...book1Res.manifest,
    atlases: {
      ...book1Res.manifest.atlases,
      ...book1VgaRefs,
    },
  };

  // 5. Merge & sort CMF + SFX audio catalogs
  const cmfCatalog = assignMoodsAndSortCmf(book2Res.cmf, book3Res.cmf);
  const sfxCatalog: SfxManifestEntry[] = [...book2Res.sfx, ...book3Res.sfx].sort(
    (a, b) => asciiCompare(a.book, b.book) || a.index - b.index,
  );

  // 6. Index every emitted file under outDir (zero orphans) and validate manifest
  const files = indexAllOutputFiles(outDir);
  const manifest: AssetManifest = {
    version: 1,
    generatedAt: DETERMINISTIC_MANIFEST_EPOCH,
    books: {
      book1: book1Manifest,
      book2: book2Res.manifest,
      book3: book3Res.manifest,
    },
    audio: {
      cmf: cmfCatalog,
      sfx: sfxCatalog,
    },
    files,
  };

  assertZeroDanglingReferences(manifest);

  const manifestPath = path.join(outDir, 'manifest.json');
  const manifestBuf = writeCanonicalJson(manifestPath, manifest);
  const manifestSha256 = sha256Buffer(manifestBuf);

  const fileEntries = Object.values(files);
  const totalFiles = fileEntries.length;
  const totalBytes = fileEntries.reduce((sum, f) => sum + f.bytes, 0) + manifestBuf.length;

  if (!opts.silent) {
    console.log(
      [
        `[extract-all] Complete -> ${outDir}`,
        `  Book I:    ${book1Res.totalEgaTiles} EGA tiles, 39 VGA synth frames, ${book1Res.chestCount} chests, ${book1Res.portalCount} portals, ${book1Res.itemCount} items, ${book1Res.vendorCount} vendors, ${book1Res.monsterCount} monsters`,
        `  Chapter 2: ${book2Res.totalPicCount} VGA images (${book2Res.screenCount} screens), ${book2Res.enemyCount} enemies, ${book2Res.spellCount} spells, ${book2Res.itemCount} items, ${book2Res.chestCount} chests`,
        `  Tyrants:   ${book3Res.totalPicCount} VGA images (${book3Res.screenCount} screens + LOGO.PCX), ${book3Res.enemyCount} enemies, ${book3Res.spellCount} spells, ${book3Res.itemCount} items, ${book3Res.chestCount} chests`,
        `  Audio:     ${cmfCatalog.length} CMF tracks + ${sfxCatalog.length} WAV clips`,
        `  Bundle:    ${totalFiles} asset files (+ manifest.json), ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`,
        `  Manifest:  sha256=${manifestSha256}`,
      ].join('\n'),
    );
  }

  return {
    outDir,
    manifestPath,
    manifestSha256,
    totalFiles,
    totalBytes,
    manifest,
  };
}

function isDirectCliExecution(): boolean {
  const invoked = process.argv[1];
  if (!invoked) return false;
  return path.resolve(invoked) === path.resolve(fileURLToPath(import.meta.url));
}

if (isDirectCliExecution()) {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(
      [
        'Usage: tsx tools/extract/extract-all.ts [--out <dir>] [--cache <dir>]',
        '',
        'Options:',
        '  --out <dir>    Target output directory (or YENDOR_EXTRACT_OUT env var; default: public/assets)',
        '  --cache <dir>  DOS archive cache directory (or YENDOR_CACHE_DIR env var; default: .cache/dos-orig)',
        '  --help         Show this help message',
      ].join('\n'),
    );
    process.exit(0);
  }

  extractAll().catch((err: unknown) => {
    console.error('[extract-all] FAILED:', err);
    process.exit(1);
  });
}
