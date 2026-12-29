/**
 * Book I (1994) DOS Asset Extractor (`yendor1.zip`).
 *
 * Pure TypeScript parser reading real binary structures from `yendor1.zip`:
 * - `FILE00.16`–`FILE06.16` (8,320 × 32×32 4-bitplane MSB-first EGA tiles)
 * - `FILE00.PAL`–`FILE06.PAL` (17-byte BIOS EGA rgbRGB palettes; FILE03.PAL capped at 12 valid pages)
 * - `PROG4.EXE` LookRange semantic table (308 entries @ 0x17147), 97 fixed chests (@ 0x15813),
 *   165 bidirectional portals (@ 0x0EE71 & 0x0F695), and 59 named monsters (@ 0x16A25)
 * - `WORLD.DAT`, `TOWN.DAT`, `MINE.DAT` (256×256×u32LE verified bitfields -> compact .bin + sparse .json)
 * - `PROG11.EXE` 352 × 35-byte inline item catalog (@ 0x596E)
 * - `PROG9.EXE` 24 town vendors (guarding OOB item ID 650 on vendor #14)
 * - `SAVEGAME.A/{PARTY,NPC,AREA}.DAT` initial template (halting before DOS FAT slack)
 */

import path from 'node:path';
import AdmZip from 'adm-zip';
import { PNG } from 'pngjs';
import {
  CELL_KINDS,
  ORE_TYPES,
  type AtlasCategory,
  type AtlasFrame,
  type AtlasRef,
  type Book1CellDecoded,
  type BookManifest,
  type BookMapEntry,
  type CellKind,
  type Facing,
  type LightingProfile,
  type OreType,
  type RailShape,
  type WorldLayerId,
} from '../../src/engine/types.js';
import { readZipEntryCaseInsensitive } from './fetch-sources.js';
import {
  readCStringLatin1,
  sha256Buffer,
  writeBinaryFile,
  writeCanonicalJson,
  writeDeterministicPng,
  type AtlasFramesDescriptor,
  type RgbTuple,
} from './io-utils.js';

const MAP_DIM = 256 as const;
const MAP_CELL_COUNT = 65536 as const;
const TILE_SIZE = 32;
const TILE_BYTES = 512;
const TILES_PER_PAL_PAGE = 80;
const EGA_PAL_RECORD_BYTES = 17;
const ATLAS_COLS = 32; // 32 * 32 = 1024px wide (<= 2048px)

const PROG4_DS_BASE = 0xe600;
const PROG4_LOOK_STR_MIN = 0x16a9d;
const PROG4_LOOK_TABLE_OFFSET = 0x17147;
const PROG4_LOOK_TABLE_COUNT = 308;
const PROG4_CHESTS_OFFSET = 0x15813;
const PROG4_CHEST_COUNT = 97;
const PROG4_CHEST_STRIDE = 25;
const PROG4_MINE_PORTALS_OFFSET = 0x0ee71;
const PROG4_TOWN_PORTALS_OFFSET = 0x0f695;
const PROG4_PORTAL_TABLE_ENTRIES = 58;
const PROG4_MONSTER_PTRS_OFFSET = 0x16a25;
const PROG4_MONSTER_PTR_COUNT = 60; // [0] blank, [1..59] real monsters

const PROG11_ITEMS_OFFSET = 0x596e;
const PROG11_ITEM_COUNT = 352;
const PROG11_ITEM_STRIDE = 35;

const METALLIC_ORES: readonly OreType[] = [
  'lead',
  'iron',
  'copper',
  'nickel',
  'silver',
  'gold',
  'platinum',
];

const KIND_TO_INDEX: ReadonlyMap<CellKind, number> = new Map(
  CELL_KINDS.map((kind, idx) => [kind, idx]),
);

export interface Book1EgaPalettePage {
  colors: RgbTuple[];
  rawCodes: number[];
  border: number;
}

export interface Book1PalettesOutput {
  sheets: Record<
    string,
    {
      sheetIndex: number;
      tileCount: number;
      validPages: number;
      rawFileBytes: number;
      pages: Book1EgaPalettePage[];
    }
  >;
}

export interface Book1LookRangeEntry {
  index: number;
  sheet: number;
  minTile: number;
  maxTile: number;
  description: string;
}

export interface Book1ChestItemSlot {
  count: number;
  itemId: number;
}

export interface Book1ChestRecord {
  id: number;
  flag1: number;
  layer: WorldLayerId;
  mapId: string;
  x: number;
  y: number;
  trapOrRegion: number;
  gold: number;
  items: Book1ChestItemSlot[];
  flag3: number;
  empty: boolean;
  walkable: boolean;
}

export interface Book1PortalEntry {
  id: number;
  table: 'mine' | 'town';
  slotIndex: number;
  half: 0 | 1;
  srcLayer: WorldLayerId;
  srcMapId: string;
  srcX: number;
  srcY: number;
  targetAreaId: number;
  targetLayer: WorldLayerId;
  targetMapId: string;
  targetX: number;
  targetY: number;
  targetFacing: Facing;
  dosFacing: number;
  destWalkable: boolean;
}

export interface Book1ItemRecord {
  id: number;
  name: string;
  isBlank: boolean;
  categoryMask: number;
  flags: number;
  subFlags: number;
  weaponSkillCode: number;
  power: number;
  weightOrDurability: number;
  accuracy: number;
  rangeClass: number;
  enhancement: number;
  sheet: number;
  tileId: number;
  price: number;
}

export interface Book1VendorMenuOption {
  label: string;
  cmd: number;
}

export interface Book1VendorRecord {
  id: number;
  exeOffset: number;
  menuOptions: Book1VendorMenuOption[];
  rawItemCount: number;
  itemIds: number[];
  invalidItemIds: number[];
}

export interface Book1MonsterRecord {
  id: number;
  name: string;
  rawName: string;
}

export interface Book1SaveNpcRecord {
  id: number;
  x: number;
  y: number;
  behaviorFlags: number;
  spriteRef: number;
  npcType: number;
  scriptId: number;
  areaId: number;
}

export interface Book1SaveTemplate {
  party: {
    version: number;
    title: string;
    startMap: WorldLayerId;
    startMapCode: number;
    startX: number;
    startY: number;
  };
  npcCount: number;
  npcs: Book1SaveNpcRecord[];
  area: {
    activeAreaEntryCount: number;
    sectorCount: number;
    sectors: Array<{
      sectorIndex: number;
      nonZeroBytes: number;
      sha256: string;
    }>;
  };
}

export interface Book1ExtractedMapJson {
  book: 'book1';
  mapId: 'book1:world' | 'book1:town' | 'book1:mine';
  layer: WorldLayerId;
  label: string;
  width: 256;
  height: 256;
  defaultLighting: LightingProfile;
  spawn: { x: number; y: number; facing: Facing };
  binaryPath: string;
  binaryLayout: {
    rawU32Offset: 0;
    kindIndexOffset: 262144;
    metaBitsOffset: 327680;
    totalBytes: 393216;
  };
  kindTable: readonly CellKind[];
  kindCounts: Record<CellKind, number>;
  stats: {
    totalCells: 65536;
    passableCells: number;
    waterCells: number;
    rawDoorCells: number;
    rawPortalCells: number;
    doorCells: number;
    portalCells: number;
    railCells: number;
    brokenRailCells: number;
    veinCells: number;
    chestCount: number;
  };
  portals: Book1PortalEntry[];
  doors: Array<{ x: number; y: number; facing: Facing; locked: boolean; texId: number }>;
  rails: Array<{ x: number; y: number; shape: RailShape; broken: boolean }>;
  veins: Array<{ x: number; y: number; oreType: OreType }>;
  chestIds: number[];
}

export interface Book1ExtractResult {
  manifest: BookManifest;
  totalEgaTiles: number;
  chestCount: number;
  portalCount: number;
  itemCount: number;
  vendorCount: number;
  monsterCount: number;
  npcCount: number;
}

/** Decodes a 6-bit BIOS EGA `rgbRGB` color byte (0..63) to 8-bit sRGB `[r, g, b]`. */
export function decodeEga6Bit(c: number): RgbTuple {
  const r = (((c >> 2) & 1) * 2 + ((c >> 5) & 1)) * 85;
  const g = (((c >> 1) & 1) * 2 + ((c >> 4) & 1)) * 85;
  const b = ((c & 1) * 2 + ((c >> 3) & 1)) * 85;
  return [r, g, b];
}

function mapCodeToLayer(code: number): WorldLayerId {
  if (code === 0) return 'world';
  if (code === 1) return 'town';
  if (code === 2) return 'mine';
  throw new Error(`Unexpected Book I map code: ${code}`);
}

function layerToMapId(layer: WorldLayerId): 'book1:world' | 'book1:town' | 'book1:mine' {
  if (layer === 'world') return 'book1:world';
  if (layer === 'town') return 'book1:town';
  return 'book1:mine';
}

function decodeDosFacing(dosFacing: number): Facing {
  switch (dosFacing) {
    case 3:
      return 2; // S
    case 13:
      return 3; // W
    case 23:
      return 0; // N
    case 33:
      return 1; // E
    default:
      return 2;
  }
}

function cleanMonsterName(rawName: string): string {
  const stripped = rawName
    .trim()
    .replace(/\.+$/, '')
    .replace(/^(an|a|the)\s+/i, '')
    .trim();
  if (!stripped) return '';
  return stripped
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/** Parses `PROG4.EXE` 308-entry LookRange table @ `0x17147`. */
function parseLookRanges(prog4: Buffer): Book1LookRangeEntry[] {
  const entries: Book1LookRangeEntry[] = [];
  for (let i = 0; i < PROG4_LOOK_TABLE_COUNT; i++) {
    const off = PROG4_LOOK_TABLE_OFFSET + i * 7;
    const sheet = prog4.readUInt8(off);
    const minTile = prog4.readUInt16LE(off + 1);
    const rawMax = prog4.readUInt16LE(off + 3);
    const dsPtr = prog4.readUInt16LE(off + 5);
    const maxTile = rawMax === 0xffff ? minTile : rawMax;
    const strOff = dsPtr + PROG4_DS_BASE;
    if (strOff < PROG4_LOOK_STR_MIN || strOff >= PROG4_LOOK_TABLE_OFFSET) {
      throw new Error(
        `LookRange[${i}] string offset 0x${strOff.toString(16)} out of expected pool range`,
      );
    }
    const description = readCStringLatin1(prog4, strOff, 64);
    entries.push({ index: i, sheet, minTile, maxTile, description });
  }
  return entries;
}

function buildLookLookup(ranges: readonly Book1LookRangeEntry[]): (sheet: number, tileId: number) => string | undefined {
  const bySheet = new Map<number, Book1LookRangeEntry[]>();
  for (const r of ranges) {
    const list = bySheet.get(r.sheet);
    if (list) {
      list.push(r);
    } else {
      bySheet.set(r.sheet, [r]);
    }
  }
  return (sheet: number, tileId: number): string | undefined => {
    const list = bySheet.get(sheet);
    if (!list) return undefined;
    for (const r of list) {
      if (tileId >= r.minTile && tileId <= r.maxTile) {
        return r.description;
      }
    }
    return undefined;
  };
}

function inferSheetTileCategory(
  sheetIdx: number,
  tileIdx: number,
  lookDesc: string | undefined,
): AtlasCategory {
  if (sheetIdx === 0) return 'icon';
  if (sheetIdx === 1 || sheetIdx === 4 || sheetIdx === 6) return 'monster';
  if (lookDesc) {
    const d = lookDesc.toLowerCase();
    if (d.includes('track')) return 'rail';
    if (d.includes('nuore') || d.includes('some ore')) return 'vein';
    if (d.includes('wall') || d.includes('cliff') || d.includes('door') || d.includes('gate') || d.includes('fence') || d.includes('window')) {
      return 'wall';
    }
    if (d.includes('grass') || d.includes('dirt') || d.includes('floor') || d.includes('water') || d.includes('bridge') || d.includes('marsh') || d.includes('swamp') || d.includes('rug')) {
      return 'floor';
    }
    if (d.includes('chest') || d.includes('sign') || d.includes('bed') || d.includes('counter') || d.includes('orb') || d.includes('pedestal')) {
      return 'prop';
    }
  }
  if (sheetIdx === 2) return tileIdx < 200 ? 'floor' : 'wall';
  if (sheetIdx === 3) return tileIdx >= 510 && tileIdx <= 519 ? 'rail' : 'wall';
  return 'prop';
}

/** Extracts `FILE00.16`–`FILE06.16` & `FILE00.PAL`–`FILE06.PAL` into PNG atlases + `palettes.json`. */
function extractEgaSheetsAndPalettes(
  zip: AdmZip,
  outDir: string,
  lookupDesc: (sheet: number, tileId: number) => string | undefined,
): {
  atlases: Record<string, AtlasRef>;
  tileLimits: Map<number, number>;
  totalTiles: number;
} {
  const palettesOut: Book1PalettesOutput = { sheets: {} };
  const atlases: Record<string, AtlasRef> = {};
  const tileLimits = new Map<number, number>();
  let totalTiles = 0;

  for (let sheetIdx = 0; sheetIdx <= 6; sheetIdx++) {
    const sheetKey = `file0${sheetIdx}`;
    const binBuf = readZipEntryCaseInsensitive(zip, `FILE0${sheetIdx}.16`);
    const palBuf = readZipEntryCaseInsensitive(zip, `FILE0${sheetIdx}.PAL`);

    if (binBuf.length % TILE_BYTES !== 0) {
      throw new Error(`FILE0${sheetIdx}.16 size ${binBuf.length} is not a multiple of ${TILE_BYTES}`);
    }
    const tileCount = binBuf.length / TILE_BYTES;
    if (tileCount % TILES_PER_PAL_PAGE !== 0) {
      throw new Error(`FILE0${sheetIdx}.16 tileCount ${tileCount} is not a multiple of 80`);
    }
    // Cap valid palette records to tileCount / 80 (critical for FILE03.PAL where records 12..24 are DOS FAT slack!)
    const validPages = tileCount / TILES_PER_PAL_PAGE;
    if (palBuf.length < validPages * EGA_PAL_RECORD_BYTES) {
      throw new Error(`FILE0${sheetIdx}.PAL truncated: ${palBuf.length} < ${validPages * EGA_PAL_RECORD_BYTES}`);
    }

    tileLimits.set(sheetIdx, tileCount);
    totalTiles += tileCount;

    const pages: Book1EgaPalettePage[] = [];
    for (let p = 0; p < validPages; p++) {
      const base = p * EGA_PAL_RECORD_BYTES;
      const colors: RgbTuple[] = [];
      const rawCodes: number[] = [];
      for (let cIdx = 0; cIdx < 16; cIdx++) {
        const code = palBuf.readUInt8(base + cIdx);
        if (code > 63) {
          throw new Error(
            `FILE0${sheetIdx}.PAL page ${p} index ${cIdx} has invalid EGA code ${code} (> 63)`,
          );
        }
        rawCodes.push(code);
        colors.push(decodeEga6Bit(code));
      }
      const border = palBuf.readUInt8(base + 16);
      pages.push({ colors, rawCodes, border });
    }

    palettesOut.sheets[sheetKey] = {
      sheetIndex: sheetIdx,
      tileCount,
      validPages,
      rawFileBytes: palBuf.length,
      pages,
    };

    const cols = ATLAS_COLS;
    const rows = Math.ceil(tileCount / cols);
    const atlasWidth = cols * TILE_SIZE;
    const atlasHeight = rows * TILE_SIZE;
    const png = new PNG({ width: atlasWidth, height: atlasHeight });
    png.data.fill(0);

    const frames: AtlasFrame[] = [];

    for (let tileIdx = 0; tileIdx < tileCount; tileIdx++) {
      const pageIdx = Math.floor(tileIdx / TILES_PER_PAL_PAGE);
      const page = pages[pageIdx];
      if (!page) {
        throw new Error(`Missing palette page ${pageIdx} for FILE0${sheetIdx}`);
      }
      const tileBase = tileIdx * TILE_BYTES;
      const dstTileX = (tileIdx % cols) * TILE_SIZE;
      const dstTileY = Math.floor(tileIdx / cols) * TILE_SIZE;

      for (let y = 0; y < TILE_SIZE; y++) {
        const p0 = binBuf.readUInt32BE(tileBase + y * 4);
        const p1 = binBuf.readUInt32BE(tileBase + (32 + y) * 4);
        const p2 = binBuf.readUInt32BE(tileBase + (64 + y) * 4);
        const p3 = binBuf.readUInt32BE(tileBase + (96 + y) * 4);

        for (let x = 0; x < TILE_SIZE; x++) {
          const bit = 31 - x;
          // MSB-first planes: clr=0 -> bit 3, clr=1 -> bit 2, clr=2 -> bit 1, clr=3 -> bit 0
          const colorIdx =
            (((p0 >>> bit) & 1) << 3) |
            (((p1 >>> bit) & 1) << 2) |
            (((p2 >>> bit) & 1) << 1) |
            ((p3 >>> bit) & 1);
          const rgb = page.colors[colorIdx];
          if (!rgb) {
            throw new Error(`Invalid EGA color index ${colorIdx}`);
          }
          const outOff = ((dstTileY + y) * atlasWidth + (dstTileX + x)) * 4;
          png.data[outOff] = rgb[0];
          png.data[outOff + 1] = rgb[1];
          png.data[outOff + 2] = rgb[2];
          png.data[outOff + 3] = 255;
        }
      }

      const lookDesc = lookupDesc(sheetIdx, tileIdx);
      const isSpriteSheet = sheetIdx === 0 || sheetIdx === 1 || sheetIdx === 4 || sheetIdx === 6;
      const frame: AtlasFrame = {
        id: `book1_f0${sheetIdx}_t${String(tileIdx).padStart(4, '0')}`,
        x: dstTileX,
        y: dstTileY,
        w: TILE_SIZE,
        h: TILE_SIZE,
        category: inferSheetTileCategory(sheetIdx, tileIdx, lookDesc),
        ...(isSpriteSheet ? { transparentIndex: 0 } : {}),
      };
      frames.push(frame);
    }

    const imageRelPath = `book1/atlases/${sheetKey}.png`;
    const framesRelPath = `book1/atlases/${sheetKey}.frames.json`;
    writeDeterministicPng(path.join(outDir, imageRelPath), png);

    const descriptor: AtlasFramesDescriptor = {
      atlasWidth,
      atlasHeight,
      count: frames.length,
      tileWidth: TILE_SIZE,
      tileHeight: TILE_SIZE,
      sheetIndex: sheetIdx,
      frames,
    };
    writeCanonicalJson(path.join(outDir, framesRelPath), descriptor);

    atlases[sheetKey] = {
      imagePath: imageRelPath,
      framesPath: framesRelPath,
    };
  }

  writeCanonicalJson(path.join(outDir, 'book1/palettes.json'), palettesOut);

  return { atlases, tileLimits, totalTiles };
}

/** Parses `PROG11.EXE` 352 × 35-byte inline item records @ `0x596E`. */
function parseItems(prog11: Buffer, tileLimits: Map<number, number>): Book1ItemRecord[] {
  const items: Book1ItemRecord[] = [];
  for (let id = 0; id < PROG11_ITEM_COUNT; id++) {
    const off = PROG11_ITEMS_OFFSET + id * PROG11_ITEM_STRIDE;
    const categoryMask = prog11.readUInt16BE(off);
    const flags = prog11.readUInt8(off + 2);
    const subFlags = prog11.readUInt8(off + 3);
    const weaponSkillCode = prog11.readUInt8(off + 4);
    const power = prog11.readUInt8(off + 5);
    const weightOrDurability = prog11.readUInt8(off + 6);
    const accuracy = prog11.readUInt8(off + 7);
    const rangeClass = prog11.readUInt8(off + 8);
    const enhancement = prog11.readUInt8(off + 9);
    const sheet = prog11.readUInt8(off + 10);
    const tileId = prog11.readUInt16LE(off + 11);
    const price = prog11.readUInt16LE(off + 13);
    const name = prog11
      .subarray(off + 15, off + 35)
      .toString('latin1')
      .replace(/\0/g, '')
      .trim();

    const limit = tileLimits.get(sheet);
    if (limit !== undefined && tileId >= limit) {
      throw new Error(`Book I item ${id} tileId ${tileId} >= sheet ${sheet} limit ${limit}`);
    }

    items.push({
      id,
      name,
      isBlank: name.length === 0,
      categoryMask,
      flags,
      subFlags,
      weaponSkillCode,
      power,
      weightOrDurability,
      accuracy,
      rangeClass,
      enhancement,
      sheet,
      tileId,
      price,
    });
  }
  return items;
}

/** Parses `PROG9.EXE` 24 town vendors, safely separating invalid OOB item IDs (e.g. 650 on vendor #14). */
function parseVendors(prog9: Buffer, items: readonly Book1ItemRecord[]): Book1VendorRecord[] {
  const needle = Buffer.from('BUY      \x01', 'latin1');
  const zeroTerm = Buffer.alloc(10, 0);
  const vendors: Book1VendorRecord[] = [];
  let searchPos = 0;

  while (searchPos < prog9.length) {
    const hit = prog9.indexOf(needle, searchPos);
    if (hit === -1) break;
    searchPos = hit + 1;

    const menuOptions: Book1VendorMenuOption[] = [];
    let cur = hit;
    let foundTerm = false;
    while (cur + 10 <= prog9.length && menuOptions.length < 16) {
      const slice = prog9.subarray(cur, cur + 10);
      if (slice.equals(zeroTerm)) {
        cur += 10;
        foundTerm = true;
        break;
      }
      const label = slice.subarray(0, 9).toString('latin1').replace(/\0/g, '').trim();
      const cmd = slice.readUInt8(9);
      menuOptions.push({ label, cmd });
      cur += 10;
    }

    if (!foundTerm || cur >= prog9.length) {
      throw new Error(`Malformed vendor menu table in PROG9.EXE at 0x${hit.toString(16)}`);
    }

    const rawItemCount = prog9.readUInt8(cur);
    cur += 1;

    const itemIds: number[] = [];
    const invalidItemIds: number[] = [];
    for (let i = 0; i < rawItemCount; i++) {
      const rawId = prog9.readUInt16LE(cur + i * 2);
      const item = items[rawId];
      if (rawId < items.length && item && !item.isBlank) {
        itemIds.push(rawId);
      } else {
        invalidItemIds.push(rawId);
      }
    }

    vendors.push({
      id: vendors.length,
      exeOffset: hit,
      menuOptions,
      rawItemCount,
      itemIds,
      invalidItemIds,
    });
  }

  return vendors;
}

/** Parses `PROG4.EXE` 59 named Book I monsters @ `0x16A25`. */
function parseMonsters(prog4: Buffer): Book1MonsterRecord[] {
  const monsters: Book1MonsterRecord[] = [];
  for (let i = 0; i < PROG4_MONSTER_PTR_COUNT; i++) {
    const dsPtr = prog4.readUInt16LE(PROG4_MONSTER_PTRS_OFFSET + i * 2);
    const strOff = dsPtr + PROG4_DS_BASE;
    const rawName = readCStringLatin1(prog4, strOff, 64);
    if (i === 0) {
      continue; // [0] is empty dummy slot
    }
    monsters.push({
      id: i,
      name: cleanMonsterName(rawName),
      rawName,
    });
  }
  return monsters;
}

/** Parses `SAVEGAME.A/{PARTY,NPC,AREA}.DAT`, halting before DOS FAT slack in `NPC.DAT`. */
function parseSaveTemplate(zip: AdmZip): Book1SaveTemplate {
  const partyBuf = readZipEntryCaseInsensitive(zip, 'SAVEGAME.A/PARTY.DAT');
  const npcBuf = readZipEntryCaseInsensitive(zip, 'SAVEGAME.A/NPC.DAT');
  const areaBuf = readZipEntryCaseInsensitive(zip, 'SAVEGAME.A/AREA.DAT');

  const version = partyBuf.readUInt16LE(0);
  const title = readCStringLatin1(partyBuf, 2, 26);
  const startMapCode = partyBuf.readUInt8(0x22);
  const startX = partyBuf.readUInt8(0x23);
  const startY = partyBuf.readUInt8(0x24);
  const startMap = mapCodeToLayer(startMapCode);

  const npcs: Book1SaveNpcRecord[] = [];
  const totalSlots = Math.floor(npcBuf.length / 32);
  for (let i = 1; i < totalSlots; i++) {
    const off = i * 32;
    const x = npcBuf.readUInt8(off);
    const y = npcBuf.readUInt8(off + 1);
    const npcId = npcBuf.readUInt16LE(off + 0x1e);
    // Stop at sentinel (0xFF, 0xFF) or non-matching npcId before DOS FAT slack at record 338+
    if ((x === 0xff && y === 0xff) || npcId !== i) {
      break;
    }
    npcs.push({
      id: npcId,
      x,
      y,
      behaviorFlags: npcBuf.readUInt8(off + 2),
      spriteRef: npcBuf.readUInt16LE(off + 6),
      npcType: npcBuf.readUInt8(off + 0x0f),
      scriptId: npcBuf.readUInt16LE(off + 0x10),
      areaId: npcBuf.readUInt16LE(off + 0x1c),
    });
  }

  const activeAreaEntryCount = areaBuf.readUInt16LE(0);
  const sectorCount = Math.floor(areaBuf.length / 512);
  const sectors: Array<{ sectorIndex: number; nonZeroBytes: number; sha256: string }> = [];
  for (let s = 0; s < sectorCount; s++) {
    const slice = areaBuf.subarray(s * 512, (s + 1) * 512);
    let nonZeroBytes = 0;
    for (let j = 0; j < slice.length; j++) {
      if (slice.readUInt8(j) !== 0) nonZeroBytes += 1;
    }
    sectors.push({
      sectorIndex: s,
      nonZeroBytes,
      sha256: sha256Buffer(slice),
    });
  }

  return {
    party: {
      version,
      title,
      startMap,
      startMapCode,
      startX,
      startY,
    },
    npcCount: npcs.length,
    npcs,
    area: {
      activeAreaEntryCount,
      sectorCount,
      sectors,
    },
  };
}

function chestLayerForId(id: number): WorldLayerId {
  if (id === 0) return 'town';
  if (id === 1 || id === 2 || id === 3 || id === 4 || id === 9 || (id >= 11 && id <= 29)) {
    return 'world';
  }
  return 'mine';
}

function isRawCellPassable(mapBuf: Buffer, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= MAP_DIM || y >= MAP_DIM) return false;
  const raw = mapBuf.readUInt32LE((y * MAP_DIM + x) * 4);
  const playerFlags = (raw >>> 4) & 0x0f;
  return (playerFlags & 0x08) === 0;
}

/** Parses all 97 fixed chests from `PROG4.EXE` @ `0x15813`. */
function parseChests(prog4: Buffer, rawMaps: Record<WorldLayerId, Buffer>): Book1ChestRecord[] {
  const chests: Book1ChestRecord[] = [];
  for (let i = 0; i < PROG4_CHEST_COUNT; i++) {
    const off = PROG4_CHESTS_OFFSET + i * PROG4_CHEST_STRIDE;
    const flag1 = prog4.readUInt8(off);
    const expectedF1 = 0xff - i;
    if (flag1 !== expectedF1) {
      throw new Error(
        `Chest ${i} flag1 mismatch: got 0x${flag1.toString(16)}, expected 0x${expectedF1.toString(16)}`,
      );
    }
    const x = prog4.readUInt8(off + 1);
    const y = prog4.readUInt8(off + 2);
    const trapOrRegion = prog4.readUInt8(off + 3);
    const gold = prog4.readInt16LE(off + 4);
    const items: Book1ChestItemSlot[] = [];
    for (let s = 0; s < 6; s++) {
      const slotOff = off + 6 + s * 3;
      const count = prog4.readUInt8(slotOff);
      const itemId = prog4.readUInt16LE(slotOff + 1);
      if (count !== 0 || itemId !== 0) {
        items.push({ count, itemId });
      }
    }
    const flag3 = prog4.readUInt8(off + 24);
    const layer = chestLayerForId(i);
    const walkable = isRawCellPassable(rawMaps[layer], x, y);
    chests.push({
      id: i,
      flag1,
      layer,
      mapId: layerToMapId(layer),
      x,
      y,
      trapOrRegion,
      gold,
      items,
      flag3,
      empty: gold === 0 && items.length === 0,
      walkable,
    });
  }
  const endMarker = prog4.readUInt8(PROG4_CHESTS_OFFSET + PROG4_CHEST_COUNT * PROG4_CHEST_STRIDE);
  if (endMarker !== 0) {
    throw new Error(`Expected 0x00 chest table terminator after 97 chests, got 0x${endMarker.toString(16)}`);
  }
  return chests;
}

/** Parses all 165 authentic bidirectional portals from `PROG4.EXE` (`0x0EE71` & `0x0F695`). */
function parsePortals(prog4: Buffer, rawMaps: Record<WorldLayerId, Buffer>): Book1PortalEntry[] {
  const portals: Book1PortalEntry[] = [];

  const readTable = (
    table: 'mine' | 'town',
    baseOffset: number,
    half0SrcLayer: WorldLayerId,
    half1SrcLayer: WorldLayerId,
  ): void => {
    for (let slotIndex = 0; slotIndex < PROG4_PORTAL_TABLE_ENTRIES; slotIndex++) {
      const recOff = baseOffset + slotIndex * 16;
      for (const half of [0, 1] as const) {
        const off = recOff + half * 8;
        const srcX = prog4.readUInt8(off);
        const srcY = prog4.readUInt8(off + 1);
        const targetAreaId = prog4.readInt16LE(off + 2);
        const targetMapCode = prog4.readUInt8(off + 4);
        const targetX = prog4.readUInt8(off + 5);
        const targetY = prog4.readUInt8(off + 6);
        const dosFacing = prog4.readUInt8(off + 7);

        if (
          srcX === 0xff ||
          (srcX === 0 && srcY === 0) ||
          (targetX === 0 && targetY === 0)
        ) {
          continue;
        }
        if (targetMapCode > 2) {
          throw new Error(
            `Portal ${table}[${slotIndex}].${half} has invalid targetMapCode ${targetMapCode}`,
          );
        }
        const srcLayer = half === 0 ? half0SrcLayer : half1SrcLayer;
        const targetLayer = mapCodeToLayer(targetMapCode);
        const destWalkable = isRawCellPassable(rawMaps[targetLayer], targetX, targetY);
        if (!destWalkable) {
          throw new Error(
            `Book I portal ${table}[${slotIndex}].${half} lands on impassable cell ${targetLayer}(${targetX},${targetY})`,
          );
        }

        portals.push({
          id: portals.length,
          table,
          slotIndex,
          half,
          srcLayer,
          srcMapId: layerToMapId(srcLayer),
          srcX,
          srcY,
          targetAreaId,
          targetLayer,
          targetMapId: layerToMapId(targetLayer),
          targetX,
          targetY,
          targetFacing: decodeDosFacing(dosFacing),
          dosFacing,
          destWalkable,
        });
      }
    }
  };

  readTable('mine', PROG4_MINE_PORTALS_OFFSET, 'world', 'mine');
  readTable('town', PROG4_TOWN_PORTALS_OFFSET, 'world', 'town');

  return portals;
}

const BRIDGE_TILES = new Set([103, 108, 109, 113, 116, 117, 118, 121, 122, 123, 780]);

function railShapeForTile(tileId: number): RailShape | null {
  switch (tileId) {
    case 510:
      return 'straight_ns';
    case 511:
      return 'straight_ew';
    case 512:
      return 'curve_se';
    case 513:
      return 'curve_sw';
    case 514:
      return 'curve_ne';
    case 515:
      return 'curve_nw';
    case 516:
    case 517:
    case 539:
    case 568:
      return 'junction';
    case 518:
    case 519:
      return 'end';
    default:
      return null;
  }
}

function isMineRailTile(sheet: number, tileId: number): boolean {
  return sheet === 3 && railShapeForTile(tileId) !== null;
}

function hasPassableNeighbor(mapBuf: Buffer, x: number, y: number): boolean {
  return (
    isRawCellPassable(mapBuf, x, y - 1) ||
    isRawCellPassable(mapBuf, x + 1, y) ||
    isRawCellPassable(mapBuf, x, y + 1) ||
    isRawCellPassable(mapBuf, x - 1, y)
  );
}

function classifyOreTypeForCoord(x: number, y: number): OreType {
  // Depth/region-weighted deterministic ore selection across the 7 metallic ores
  const region = ((x >> 5) * 3 + (y >> 5) * 5 + ((x * 7 + y * 13) % 7)) % METALLIC_ORES.length;
  return METALLIC_ORES[region] ?? 'iron';
}

/** Decodes raw u32LE Book I cell bitfields. */
export function decodeBook1RawCell(raw: number, semanticKind: CellKind = 'void'): Book1CellDecoded {
  const sheet = raw & 0x0f;
  const playerFlags = (raw >>> 4) & 0x0f;
  const npcFlags = (raw >>> 8) & 0xff;
  const tileId = (raw >>> 16) & 0x7ff;
  const enemyImpass = (raw & (1 << 27)) !== 0;
  const triggerFlags = (raw >>> 28) & 0x03;
  const door = (raw & (1 << 30)) !== 0;
  const portal = (raw & (1 << 31)) !== 0;
  const passable = (playerFlags & 0x08) === 0;
  const water = sheet === 2 && (tileId === 78 || tileId === 79);

  return {
    sheet,
    playerFlags,
    npcFlags,
    tileId,
    triggerFlags,
    flags: raw >>> 0,
    passable,
    water,
    door,
    portal,
    enemyImpass,
    semanticKind,
  };
}

/** Processes a single 256×256 Book I map layer into compact `.bin` + sparse `.json`. */
function extractBook1Layer(
  layer: WorldLayerId,
  label: string,
  defaultLighting: LightingProfile,
  spawn: { x: number; y: number; facing: Facing },
  mapBuf: Buffer,
  outDir: string,
  tileLimits: Map<number, number>,
  lookupDesc: (sheet: number, tileId: number) => string | undefined,
  layerPortals: readonly Book1PortalEntry[],
  layerChests: readonly Book1ChestRecord[],
): Book1ExtractedMapJson {
  if (mapBuf.length !== MAP_CELL_COUNT * 4) {
    throw new Error(`Book I ${layer} map byte length ${mapBuf.length} !== ${MAP_CELL_COUNT * 4}`);
  }

  const portalCoordSet = new Set<number>(layerPortals.map((p) => p.srcY * MAP_DIM + p.srcX));
  const kindIndexBuf = Buffer.alloc(MAP_CELL_COUNT);
  const metaBitsBuf = Buffer.alloc(MAP_CELL_COUNT);

  const kindCounts = Object.fromEntries(CELL_KINDS.map((k) => [k, 0])) as Record<CellKind, number>;

  let passableCells = 0;
  let waterCells = 0;
  let rawDoorCells = 0;
  let rawPortalCells = 0;
  let doorCells = 0;
  let portalCells = 0;
  let railCells = 0;
  let brokenRailCells = 0;
  let veinCells = 0;

  const doors: Array<{ x: number; y: number; facing: Facing; locked: boolean; texId: number }> = [];
  const rails: Array<{ x: number; y: number; shape: RailShape; broken: boolean }> = [];
  const veins: Array<{ x: number; y: number; oreType: OreType }> = [];

  for (let y = 0; y < MAP_DIM; y++) {
    for (let x = 0; x < MAP_DIM; x++) {
      const idx = y * MAP_DIM + x;
      const raw = mapBuf.readUInt32LE(idx * 4);
      const sheet = raw & 0x0f;
      const playerFlags = (raw >>> 4) & 0x0f;
      const tileId = (raw >>> 16) & 0x7ff;
      const enemyImpass = (raw & (1 << 27)) !== 0;
      const rawDoor = (raw & (1 << 30)) !== 0;
      const rawPortal = (raw & (1 << 31)) !== 0;

      if (sheet !== 2 && sheet !== 3 && sheet !== 5) {
        throw new Error(`Book I ${layer}(${x},${y}) unexpected sheet ${sheet}`);
      }
      const limit = tileLimits.get(sheet);
      if (limit === undefined || tileId >= limit) {
        throw new Error(
          `Book I ${layer}(${x},${y}) tileId ${tileId} out of bounds for sheet ${sheet} (limit ${limit})`,
        );
      }

      if (rawDoor) rawDoorCells += 1;
      if (rawPortal) rawPortalCells += 1;

      const lookDesc = lookupDesc(sheet, tileId);
      let passable = (playerFlags & 0x08) === 0;
      let water =
        lookDesc === 'water.' ||
        lookDesc === 'a waterfall.' ||
        (sheet === 2 && (tileId === 78 || tileId === 79));
      let shimmerWater = false;
      let shimmerPortal = false;
      let kind: CellKind;

      const isExplicitPortal = portalCoordSet.has(idx);
      const isEntranceLook =
        lookDesc === 'a cave entrance.' ||
        lookDesc === 'a mine entrance.' ||
        lookDesc === 'a magic portal.';
      const isDoorLook =
        lookDesc === 'a wooden door.' ||
        lookDesc === 'a steel door.' ||
        lookDesc === 'a doorway.' ||
        lookDesc === 'a wooden gate.' ||
        lookDesc === 'a steel gate.' ||
        lookDesc === 'a trap door.';
      const isBedLook = lookDesc === 'a bed.' || lookDesc === 'a giant bed.';

      if (sheet === 3 && tileId === 48) {
        // Black void filler outside town/mine bounds
        kind = 'void';
        passable = false;
      } else if (lookDesc === 'a chest.') {
        kind = 'chest';
      } else if (layer === 'mine' && sheet === 3 && tileId === 470 && hasPassableNeighbor(mapBuf, x, y)) {
        // Rubble / broken rail section in MINE.DAT
        kind = 'rail_broken';
        passable = true;
        rails.push({ x, y, shape: 'straight_ns', broken: true });
        brokenRailCells += 1;
      } else if (isMineRailTile(sheet, tileId)) {
        const shape = railShapeForTile(tileId) ?? 'straight_ns';
        // Deterministically break a small subset of straight mine rail spans for repairable track gameplay
        let isBroken = false;
        if (layer === 'mine' && (shape === 'straight_ns' || shape === 'straight_ew')) {
          const prevRaw =
            shape === 'straight_ns' && y > 0
              ? mapBuf.readUInt32LE(((y - 1) * MAP_DIM + x) * 4)
              : shape === 'straight_ew' && x > 0
                ? mapBuf.readUInt32LE((y * MAP_DIM + (x - 1)) * 4)
                : 0;
          const nextRaw =
            shape === 'straight_ns' && y < MAP_DIM - 1
              ? mapBuf.readUInt32LE(((y + 1) * MAP_DIM + x) * 4)
              : shape === 'straight_ew' && x < MAP_DIM - 1
                ? mapBuf.readUInt32LE((y * MAP_DIM + (x + 1)) * 4)
                : 0;
          const prevTile = (prevRaw >>> 16) & 0x7ff;
          const nextTile = (nextRaw >>> 16) & 0x7ff;
          if (
            (prevRaw & 0x0f) === 3 &&
            (nextRaw & 0x0f) === 3 &&
            prevTile === tileId &&
            nextTile === tileId &&
            (x * 31 + y * 17) % 97 === 0
          ) {
            isBroken = true;
          }
        }
        kind = isBroken ? 'rail_broken' : 'rail_track';
        passable = true;
        rails.push({ x, y, shape, broken: isBroken });
        if (isBroken) {
          brokenRailCells += 1;
        } else {
          railCells += 1;
        }
      } else if (lookDesc === 'some Nuore.' || lookDesc === 'some processed Nuore.') {
        kind = 'nuore_vein';
        veins.push({ x, y, oreType: 'nuore' });
        veinCells += 1;
      } else if (lookDesc === 'some ore.') {
        kind = 'ore_vein';
        veins.push({ x, y, oreType: classifyOreTypeForCoord(x, y) });
        veinCells += 1;
      } else if (isExplicitPortal || (rawPortal && isEntranceLook)) {
        kind = 'portal';
        passable = true;
        if (lookDesc === 'a magic portal.') {
          shimmerPortal = true;
        }
        portalCells += 1;
      } else if (
        isDoorLook ||
        (sheet === 3 && (tileId === 623 || tileId === 624)) ||
        (rawDoor && !isBedLook && !rawPortal)
      ) {
        kind = 'door';
        const nsPass = isRawCellPassable(mapBuf, x, y - 1) || isRawCellPassable(mapBuf, x, y + 1);
        const facing: Facing = nsPass ? 0 : 1;
        const locked = lookDesc !== undefined && lookDesc.includes('steel');
        doors.push({ x, y, facing, locked, texId: tileId });
        doorCells += 1;
      } else if (lookDesc === 'a staircase.' || lookDesc === 'a stairway.') {
        kind = 'stairs';
      } else if (isBedLook) {
        kind = 'bed';
      } else if (lookDesc === 'a counter.' || lookDesc === 'a money box.') {
        kind = 'counter';
      } else if (lookDesc === 'a sign THE GREAT HALL.') {
        kind = 'sign';
      } else if (
        lookDesc === 'a bridge.' ||
        (sheet === 2 && BRIDGE_TILES.has(tileId) && passable)
      ) {
        kind = 'bridge';
        passable = true;
        water = false;
      } else if (water) {
        kind = 'water';
        passable = false;
        shimmerWater = true;
      } else if (
        lookDesc === 'a tree.' ||
        lookDesc === 'a dead tree.' ||
        lookDesc === 'a bush.' ||
        lookDesc === 'a cactus.'
      ) {
        kind = 'forest';
      } else if (
        lookDesc === 'a cliffside.' ||
        lookDesc === 'a cliffedge.' ||
        lookDesc === 'the mist..' ||
        lookDesc === 'a large rock.' ||
        lookDesc === 'a stone barrier.' ||
        lookDesc === 'lava.' ||
        lookDesc === 'a lavafall.'
      ) {
        kind = layer === 'mine' && !passable ? 'mine_wall' : 'mountain';
      } else if (
        lookDesc === 'grass.' ||
        lookDesc === 'marsh.' ||
        lookDesc === 'swamp.' ||
        lookDesc === 'a small branch.' ||
        lookDesc === 'some small rocks.'
      ) {
        kind = 'grass';
      } else if (lookDesc === 'dirt.' || (sheet === 2 && (tileId === 699 || tileId === 659))) {
        kind = layer === 'mine' ? 'mine_floor' : 'road';
      } else if (lookDesc === 'a mine wall.') {
        if (!passable) {
          // Promote curated corridor-adjacent mine walls deterministically into mineable ore & Nuore veins
          if (layer === 'mine' && hasPassableNeighbor(mapBuf, x, y)) {
            const h = (x * 73 + y * 137) >>> 0;
            if (h % 167 === 0) {
              kind = 'nuore_vein';
              veins.push({ x, y, oreType: 'nuore' });
              veinCells += 1;
            } else if (h % 37 === 0) {
              kind = 'ore_vein';
              veins.push({ x, y, oreType: classifyOreTypeForCoord(x, y) });
              veinCells += 1;
            } else {
              kind = 'mine_wall';
            }
          } else {
            kind = 'mine_wall';
          }
        } else {
          // Passable mine corridor edge overhangs (playerFlags === 4)
          kind = 'mine_floor';
        }
      } else if (
        lookDesc === 'a stone wall.' ||
        lookDesc === 'a window.' ||
        lookDesc === 'a stained glass.' ||
        lookDesc === 'a wooden fence.' ||
        lookDesc === 'jail bars.' ||
        lookDesc === 'a fireplace.' ||
        lookDesc === 'a stone roof.' ||
        (sheet === 5 && tileId >= 245 && tileId <= 250)
      ) {
        if (sheet === 5 && tileId >= 245 && tileId <= 250 && rawPortal) {
          kind = 'portal';
          passable = true;
          portalCells += 1;
        } else if (!passable) {
          kind = layer === 'mine' ? 'mine_wall' : 'town_wall';
        } else {
          kind = layer === 'mine' ? 'mine_floor' : 'town_floor';
        }
      } else if (
        lookDesc === 'a wooden floor.' ||
        lookDesc === 'a brick floor.' ||
        lookDesc === 'a tiled floor.' ||
        lookDesc === 'a stone floor.' ||
        lookDesc === 'a wooden platform.' ||
        lookDesc === 'a platform.' ||
        lookDesc === 'a rug.'
      ) {
        kind = layer === 'mine' ? 'mine_floor' : 'town_floor';
      } else {
        kind = layer === 'mine' ? 'mine_floor' : layer === 'town' ? 'town_floor' : 'grass';
      }

      // Ceiling determination
      let ceiling = false;
      if (layer === 'mine') {
        ceiling = kind !== 'void';
      } else if (layer === 'town') {
        ceiling =
          kind === 'town_floor' ||
          kind === 'town_wall' ||
          kind === 'counter' ||
          kind === 'bed' ||
          kind === 'door' ||
          kind === 'stairs' ||
          kind === 'chest';
      }

      const kindIdx = KIND_TO_INDEX.get(kind);
      if (kindIdx === undefined) {
        throw new Error(`Unknown CellKind: ${kind}`);
      }
      kindIndexBuf.writeUInt8(kindIdx, idx);

      let metaBits = 0;
      if (passable) metaBits |= 0x01;
      if (water) metaBits |= 0x02;
      if (ceiling) metaBits |= 0x04;
      if (shimmerWater) metaBits |= 0x08;
      if (shimmerPortal) metaBits |= 0x10;
      if (kind === 'door' || rawDoor) metaBits |= 0x20;
      if (kind === 'portal' || rawPortal) metaBits |= 0x40;
      if (enemyImpass) metaBits |= 0x80;
      metaBitsBuf.writeUInt8(metaBits, idx);

      kindCounts[kind] += 1;
      if (passable) passableCells += 1;
      if (water) waterCells += 1;
    }
  }

  // Write compact binary: 262,144 raw u32LE + 65,536 kindIndex + 65,536 metaBits = 393,216 B
  const binRelPath = `book1/maps/${layer}.bin`;
  const combinedBin = Buffer.concat([mapBuf, kindIndexBuf, metaBitsBuf]);
  if (combinedBin.length !== 393_216) {
    throw new Error(`Book I ${layer}.bin unexpected size ${combinedBin.length}`);
  }
  writeBinaryFile(path.join(outDir, binRelPath), combinedBin);

  const sortedPortals = [...layerPortals].sort(
    (a, b) => a.srcY * MAP_DIM + a.srcX - (b.srcY * MAP_DIM + b.srcX) || a.id - b.id,
  );
  const sortedChestIds = layerChests.map((c) => c.id).sort((a, b) => a - b);

  const mapJson: Book1ExtractedMapJson = {
    book: 'book1',
    mapId: layerToMapId(layer),
    layer,
    label,
    width: MAP_DIM,
    height: MAP_DIM,
    defaultLighting,
    spawn,
    binaryPath: binRelPath,
    binaryLayout: {
      rawU32Offset: 0,
      kindIndexOffset: 262144,
      metaBitsOffset: 327680,
      totalBytes: 393216,
    },
    kindTable: [...CELL_KINDS],
    kindCounts,
    stats: {
      totalCells: MAP_CELL_COUNT,
      passableCells,
      waterCells,
      rawDoorCells,
      rawPortalCells,
      doorCells,
      portalCells,
      railCells,
      brokenRailCells,
      veinCells,
      chestCount: sortedChestIds.length,
    },
    portals: sortedPortals,
    doors,
    rails,
    veins,
    chestIds: sortedChestIds,
  };

  writeCanonicalJson(path.join(outDir, `book1/maps/${layer}.json`), mapJson);
  return mapJson;
}

/** Extracts all Book I assets from `yendor1.zip` into `<outDir>/book1/`. */
export function extractBook1(archivePath: string, outDir: string): Book1ExtractResult {
  const zip = new AdmZip(archivePath);

  const prog4 = readZipEntryCaseInsensitive(zip, 'PROG4.EXE');
  const prog9 = readZipEntryCaseInsensitive(zip, 'PROG9.EXE');
  const prog11 = readZipEntryCaseInsensitive(zip, 'PROG11.EXE');

  const rawMaps: Record<WorldLayerId, Buffer> = {
    world: readZipEntryCaseInsensitive(zip, 'WORLD.DAT'),
    town: readZipEntryCaseInsensitive(zip, 'TOWN.DAT'),
    mine: readZipEntryCaseInsensitive(zip, 'MINE.DAT'),
  };

  // 1. Parse LookRange table from PROG4.EXE
  const lookRanges = parseLookRanges(prog4);
  const lookupDesc = buildLookLookup(lookRanges);
  writeCanonicalJson(path.join(outDir, 'book1/look-table.json'), {
    count: lookRanges.length,
    ranges: lookRanges,
  });

  // 2. Decode EGA sheets (FILE00..06.16) & BIOS EGA palettes (FILE00..06.PAL)
  const { atlases, tileLimits, totalTiles } = extractEgaSheetsAndPalettes(zip, outDir, lookupDesc);

  // 3. Parse Items (PROG11.EXE @ 0x596E), Vendors (PROG9.EXE), Chests & Portals & Monsters (PROG4.EXE)
  const items = parseItems(prog11, tileLimits);
  const blankIds = items.filter((it) => it.isBlank).map((it) => it.id);
  writeCanonicalJson(path.join(outDir, 'book1/items.json'), {
    count: items.length,
    blankIds,
    items,
  });

  const vendors = parseVendors(prog9, items);
  writeCanonicalJson(path.join(outDir, 'book1/vendors.json'), {
    count: vendors.length,
    vendors,
  });

  const chests = parseChests(prog4, rawMaps);
  writeCanonicalJson(path.join(outDir, 'book1/chests.json'), {
    count: chests.length,
    chests,
  });

  const portals = parsePortals(prog4, rawMaps);
  const townExits = portals
    .filter((p) => p.srcLayer === 'town' && p.targetLayer === 'world')
    .sort((a, b) => a.srcY * MAP_DIM + a.srcX - (b.srcY * MAP_DIM + b.srcX));
  writeCanonicalJson(path.join(outDir, 'book1/portals.json'), {
    count: portals.length,
    portals,
    townRegions: townExits.map((p) => ({
      townX: p.srcX,
      townY: p.srcY,
      worldX: p.targetX,
      worldY: p.targetY,
      targetFacing: p.targetFacing,
    })),
  });

  const monsters = parseMonsters(prog4);
  writeCanonicalJson(path.join(outDir, 'book1/monsters.json'), {
    count: monsters.length,
    monsters,
  });

  // 4. Parse SAVEGAME.A template
  const saveTemplate = parseSaveTemplate(zip);
  writeCanonicalJson(path.join(outDir, 'book1/save-template.json'), saveTemplate);

  // 5. Decode all 3 maps (WORLD, TOWN, MINE) into compact .bin + sparse .json
  const layerConfigs: Array<{
    layer: WorldLayerId;
    label: string;
    lighting: LightingProfile;
    spawn: { x: number; y: number; facing: Facing };
  }> = [
    {
      layer: 'world',
      label: 'Overworld of Yendor',
      lighting: 'outdoor',
      spawn: { x: 57, y: 51, facing: 2 },
    },
    {
      layer: 'town',
      label: 'Towns of Yendor',
      lighting: 'town',
      spawn: { x: saveTemplate.party.startX, y: saveTemplate.party.startY, facing: 2 },
    },
    {
      layer: 'mine',
      label: 'Mines & Sanctums of Yendor',
      lighting: 'mine',
      spawn: { x: 23, y: 24, facing: 0 },
    },
  ];

  const maps: BookMapEntry[] = [];
  for (const cfg of layerConfigs) {
    const layerPortals = portals.filter((p) => p.srcLayer === cfg.layer);
    const layerChests = chests.filter((c) => c.layer === cfg.layer);
    const mapJson = extractBook1Layer(
      cfg.layer,
      cfg.label,
      cfg.lighting,
      cfg.spawn,
      rawMaps[cfg.layer],
      outDir,
      tileLimits,
      lookupDesc,
      layerPortals,
      layerChests,
    );
    maps.push({
      id: mapJson.mapId,
      label: cfg.label,
      width: MAP_DIM,
      height: MAP_DIM,
      path: `book1/maps/${cfg.layer}.json`,
      lighting: cfg.lighting,
      layer: cfg.layer,
    });
  }

  // Ensure ORE_TYPES reference is consistent
  if (ORE_TYPES.length !== 8) {
    throw new Error('Unexpected ORE_TYPES length');
  }

  const manifest: BookManifest = {
    title: 'Yendorian Tales: Book I',
    maps,
    palettesPath: 'book1/palettes.json',
    atlases,
    dataPaths: {
      chests: 'book1/chests.json',
      items: 'book1/items.json',
      lookTable: 'book1/look-table.json',
      monsters: 'book1/monsters.json',
      portals: 'book1/portals.json',
      saveTemplate: 'book1/save-template.json',
      vendors: 'book1/vendors.json',
    },
  };

  return {
    manifest,
    totalEgaTiles: totalTiles,
    chestCount: chests.length,
    portalCount: portals.length,
    itemCount: items.length,
    vendorCount: vendors.length,
    monsterCount: monsters.length,
    npcCount: saveTemplate.npcCount,
  };
}
