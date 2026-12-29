/**
 * Chapter 2 (1996, `y2_unpacked.zip`) & The Tyrants of Thaine (1997, `yendor3.zip`)
 * Pure-TypeScript DOS Binary, VGA Graphics, PCX v5 & CMF/VOC->WAV Audio Extractor.
 *
 * Dynamically locates the authoritative `WORLD.DAT` master section table and `PIC_CATS`
 * descriptor table directly inside `Sw.exe`/`sw1.exe` or `REGISTER.EXE`, validating exact
 * EOF coverage with zero hardcoded build-specific offsets.
 */

import path from 'node:path';
import AdmZip from 'adm-zip';
import { PNG } from 'pngjs';
import type {
  AtlasCategory,
  AtlasFrame,
  AtlasRef,
  BookManifest,
  CmfHeader,
  CmfManifestEntry,
  ExtractedEnemyRecord,
  LightingProfile,
  MonsterIdleMode,
  SfxManifestEntry,
} from '../../src/engine/types.js';
import {
  findZipEntryCaseInsensitive,
  readZipEntryCaseInsensitive,
} from './fetch-sources.js';
import {
  readCStringLatin1,
  sha256Buffer,
  writeBinaryFile,
  writeCanonicalJson,
  writeDeterministicPng,
  type AtlasFramesDescriptor,
  type RgbTuple,
  type VgaPalette,
} from './io-utils.js';

export type Yendor23BookId = 'book2' | 'book3';

export interface MasterTableResult {
  exeOffset: number;
  offsets: number[];
}

export interface PicCategoryDescriptor {
  index: number;
  picSize: number;
  width: number;
  height: number;
  fileOffset: number;
  count: number;
}

export interface Yendor23ExtractResult {
  book: Yendor23BookId;
  manifest: BookManifest;
  cmf: CmfManifestEntry[];
  sfx: SfxManifestEntry[];
  palette0: VgaPalette;
  palette2: VgaPalette;
  rawPal0: Uint8Array;
  rawPal2: Uint8Array;
  font8x8Blobs: Buffer[];
  totalPicCount: number;
  screenCount: number;
  enemyCount: number;
  spellCount: number;
  itemCount: number;
  chestCount: number;
  npcCount: number;
}

const PIC_CATS_MAGIC = Buffer.from([
  0xf4, 0xf5, 0x00, 0x00, 0x3e, 0x01, 0xc6, 0x00, 0x00, 0x00, 0x00, 0x00,
]);
const CTMF_MAGIC = Buffer.from('CTMF', 'ascii');
const VOC_MAGIC = Buffer.from('Creative Voice File\x1a', 'ascii');

const MAX_ATLAS_DIM = 4096;

interface CatConfig {
  key: string;
  fileStem: string;
  atlasCategory: AtlasCategory;
  transparent255: boolean;
}

const CAT_CONFIGS: Readonly<Record<number, CatConfig>> = Object.freeze({
  1: { key: 'cat1_walls', fileStem: 'cat1_walls', atlasCategory: 'wall', transparent255: true },
  2: {
    key: 'cat2_monsters_narrow',
    fileStem: 'cat2_monsters_narrow',
    atlasCategory: 'monster',
    transparent255: true,
  },
  3: {
    key: 'cat3_monsters_wide',
    fileStem: 'cat3_monsters_wide',
    atlasCategory: 'monster',
    transparent255: true,
  },
  4: { key: 'cat4_floors', fileStem: 'cat4_floors', atlasCategory: 'floor', transparent255: false },
  5: {
    key: 'cat5_ceilings',
    fileStem: 'cat5_ceilings',
    atlasCategory: 'ceiling',
    transparent255: false,
  },
  6: {
    key: 'cat6_paperdolls',
    fileStem: 'cat6_paperdolls',
    atlasCategory: 'paperdoll',
    transparent255: true,
  },
  7: {
    key: 'cat7_portraits',
    fileStem: 'cat7_portraits',
    atlasCategory: 'portrait',
    transparent255: true,
  },
  8: { key: 'cat8_icons', fileStem: 'cat8_icons', atlasCategory: 'icon', transparent255: true },
  9: { key: 'cat9_glyphs', fileStem: 'cat9_glyphs', atlasCategory: 'glyph', transparent255: true },
});

/** Dynamically locates the authoritative `WORLD.DAT` section offset table inside the game EXE. */
export function locateWorldMasterTable(exeBuf: Buffer, worldByteLength: number): MasterTableResult {
  const needle = Buffer.allocUnsafe(4);
  needle.writeUInt32LE(worldByteLength, 0);

  const matches: MasterTableResult[] = [];
  let pos = 0;
  while (pos <= exeBuf.length - 4) {
    const idx = exeBuf.indexOf(needle, pos);
    if (idx === -1) break;
    pos = idx + 1;

    const offsets: number[] = [worldByteLength];
    let cur = idx - 4;
    while (cur >= 0) {
      const val = exeBuf.readUInt32LE(cur);
      const prev = offsets[offsets.length - 1];
      if (prev !== undefined && val <= prev) {
        offsets.push(val);
        if (val === 0) break;
        cur -= 4;
      } else {
        break;
      }
    }
    offsets.reverse();
    if (
      offsets.length >= 20 &&
      offsets[0] === 0 &&
      offsets[offsets.length - 1] === worldByteLength
    ) {
      matches.push({ exeOffset: cur, offsets });
    }
  }

  if (matches.length !== 1 || !matches[0]) {
    throw new Error(`Expected 1 WORLD.DAT master table, found ${matches.length}`);
  }
  return matches[0];
}

/** Dynamically locates the 10 × 16-byte `PIC_CATS` table inside the game EXE and verifies exact EOF. */
export function locatePicCats(exeBuf: Buffer, picturesByteLength: number): PicCategoryDescriptor[] {
  const first = exeBuf.indexOf(PIC_CATS_MAGIC);
  if (first === -1) {
    throw new Error('Could not locate PIC_CATS magic in game executable');
  }
  const second = exeBuf.indexOf(PIC_CATS_MAGIC, first + 1);
  if (second !== -1) {
    throw new Error(`Expected unique PIC_CATS magic in EXE, found duplicate at 0x${second.toString(16)}`);
  }

  const rawEntries: Array<{ picSize: number; width: number; height: number; fileOffset: number }> = [];
  for (let i = 0; i < 10; i++) {
    const off = first + i * 16;
    const picSize = exeBuf.readUInt32LE(off);
    const width = exeBuf.readUInt16LE(off + 4);
    const height = exeBuf.readUInt16LE(off + 6);
    const fileOffset = exeBuf.readUInt32LE(off + 8);
    if (picSize !== width * height) {
      throw new Error(`PIC_CATS[${i}] picSize ${picSize} !== ${width}*${height}`);
    }
    rawEntries.push({ picSize, width, height, fileOffset });
  }

  const descriptors: PicCategoryDescriptor[] = [];
  for (let i = 0; i < 10; i++) {
    const cur = rawEntries[i];
    if (!cur) throw new Error(`Missing PIC_CATS entry ${i}`);
    const nextOff = i < 9 ? (rawEntries[i + 1]?.fileOffset ?? picturesByteLength) : picturesByteLength;
    const span = nextOff - cur.fileOffset;
    if (span < 0 || span % cur.picSize !== 0) {
      throw new Error(
        `PIC_CATS[${i}] span ${span} is not a clean non-negative multiple of picSize ${cur.picSize}`,
      );
    }
    descriptors.push({
      index: i,
      picSize: cur.picSize,
      width: cur.width,
      height: cur.height,
      fileOffset: cur.fileOffset,
      count: span / cur.picSize,
    });
  }

  return descriptors;
}

/** Scales 6-bit VGA DAC component (`0..63`) to 8-bit sRGB (`0..255`). */
export function scaleVga6Bit(v: number): number {
  if (v < 0 || v > 63) {
    throw new Error(`VGA DAC component ${v} out of valid 6-bit range 0..63`);
  }
  return Math.round((v * 255) / 63);
}

/** Decodes 4-byte big-endian packed BCD integer (8 decimal digits) used in `EnemyRecord` rewards. */
export function decodePackedBcd4BE(buf: Buffer, offset: number): number {
  let value = 0;
  for (let i = 0; i < 4; i++) {
    const byte = buf.readUInt8(offset + i);
    const hi = (byte >>> 4) & 0x0f;
    const lo = byte & 0x0f;
    if (hi > 9 || lo > 9) {
      throw new Error(`Invalid packed BCD byte 0x${byte.toString(16)} at offset +${offset + i}`);
    }
    value = value * 100 + hi * 10 + lo;
  }
  return value;
}

/** Pure-TS 8-bit unsigned mono RIFF WAVE PCM encoder (44-byte header). */
export function encodeWav8BitMono(pcm: Uint8Array, sampleRate: number): Buffer {
  const dataLen = pcm.length;
  const buf = Buffer.allocUnsafe(44 + dataLen);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate, 28); // ByteRate = sampleRate * 1 * 1
  buf.writeUInt16LE(1, 32); // BlockAlign
  buf.writeUInt16LE(8, 34); // BitsPerSample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataLen, 40);
  buf.set(pcm, 44);
  return buf;
}

/** Pure-TS PCX v5 8-bit RLE decoder with 256-color 8-bit VGA tail palette (for `yendor3/LOGO.PCX`). */
export function decodePcxV5ToPng(pcxBuf: Buffer): PNG {
  if (pcxBuf.length < 128 + 769) {
    throw new Error(`PCX buffer too short: ${pcxBuf.length}`);
  }
  const manuf = pcxBuf.readUInt8(0);
  const version = pcxBuf.readUInt8(1);
  const encoding = pcxBuf.readUInt8(2);
  const bpp = pcxBuf.readUInt8(3);
  const xmin = pcxBuf.readUInt16LE(4);
  const ymin = pcxBuf.readUInt16LE(6);
  const xmax = pcxBuf.readUInt16LE(8);
  const ymax = pcxBuf.readUInt16LE(10);
  const nPlanes = pcxBuf.readUInt8(65);
  const bytesPerLine = pcxBuf.readUInt16LE(66);

  if (manuf !== 0x0a || version !== 5 || encoding !== 1 || bpp !== 8 || nPlanes !== 1) {
    throw new Error(
      `Unsupported PCX header: manuf=${manuf}, ver=${version}, enc=${encoding}, bpp=${bpp}, planes=${nPlanes}`,
    );
  }

  const width = xmax - xmin + 1;
  const height = ymax - ymin + 1;
  const palMarkerPos = pcxBuf.length - 769;
  if (pcxBuf.readUInt8(palMarkerPos) !== 0x0c) {
    throw new Error(`Missing 0x0C VGA palette marker at PCX tail offset ${palMarkerPos}`);
  }

  const palette: RgbTuple[] = [];
  for (let i = 0; i < 256; i++) {
    const off = palMarkerPos + 1 + i * 3;
    palette.push([pcxBuf.readUInt8(off), pcxBuf.readUInt8(off + 1), pcxBuf.readUInt8(off + 2)]);
  }

  const outLen = height * bytesPerLine;
  const pixels = new Uint8Array(outLen);
  let src = 128;
  let dst = 0;
  while (dst < outLen && src < palMarkerPos) {
    const b = pcxBuf.readUInt8(src++);
    if ((b & 0xc0) === 0xc0) {
      const count = b & 0x3f;
      if (src >= palMarkerPos) {
        throw new Error('Unexpected EOF during PCX RLE run');
      }
      const value = pcxBuf.readUInt8(src++);
      const fillEnd = Math.min(outLen, dst + count);
      pixels.fill(value, dst, fillEnd);
      dst = fillEnd;
    } else {
      pixels[dst++] = b;
    }
  }

  if (dst !== outLen) {
    throw new Error(`PCX decode incomplete: decoded ${dst} of ${outLen} pixels`);
  }

  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = pixels[y * bytesPerLine + x] ?? 0;
      const rgb = palette[idx];
      if (!rgb) throw new Error(`PCX palette lookup failed for ${idx}`);
      const off = (y * width + x) * 4;
      png.data[off] = rgb[0];
      png.data[off + 1] = rgb[1];
      png.data[off + 2] = rgb[2];
      png.data[off + 3] = 255;
    }
  }
  return png;
}

function getSection(worldBuf: Buffer, offsets: readonly number[], index: number): Buffer {
  const start = offsets[index];
  const end = offsets[index + 1];
  if (start === undefined || end === undefined || end < start || end > worldBuf.length) {
    throw new Error(`Invalid WORLD.DAT section index ${index}`);
  }
  return worldBuf.subarray(start, end);
}

/** Deterministic zero-miss horizontal L1 RGB gradient selector for `cat[0]` 318×198 screens. */
function selectBestPaletteForScreen(
  blob: Buffer,
  width: number,
  height: number,
  palettes: readonly VgaPalette[],
  transparentOverlay: boolean,
): number {
  const usedIndices = new Uint8Array(256);
  for (let i = 0; i < blob.length; i++) {
    usedIndices[blob.readUInt8(i)] = 1;
  }

  let bestIdx = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let fallbackIdx = 0;
  let fallbackScore = Number.POSITIVE_INFINITY;

  for (let p = 0; p < palettes.length; p++) {
    const pal = palettes[p];
    if (!pal) continue;

    // Count non-zero non-255 used indices that map to pure black (0,0,0)
    let blackMisses = 0;
    for (let idx = 1; idx < 255; idx++) {
      if (usedIndices[idx] === 1) {
        const c = pal[idx];
        if (c && c[0] === 0 && c[1] === 0 && c[2] === 0) {
          blackMisses += 1;
        }
      }
    }

    let gradSum = 0;
    let gradCount = 0;
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      for (let x = 0; x < width - 1; x++) {
        const a = blob.readUInt8(rowOff + x);
        const b = blob.readUInt8(rowOff + x + 1);
        if (transparentOverlay && (a === 255 || b === 255)) {
          continue;
        }
        const ca = pal[a];
        const cb = pal[b];
        if (!ca || !cb) continue;
        gradSum += Math.abs(ca[0] - cb[0]) + Math.abs(ca[1] - cb[1]) + Math.abs(ca[2] - cb[2]);
        gradCount += 1;
      }
    }
    const meanGrad = gradCount > 0 ? gradSum / gradCount : Number.POSITIVE_INFINITY;

    if (meanGrad < fallbackScore) {
      fallbackScore = meanGrad;
      fallbackIdx = p;
    }
    if (blackMisses <= 2 && meanGrad < bestScore) {
      bestScore = meanGrad;
      bestIdx = p;
    }
  }

  return Number.isFinite(bestScore) ? bestIdx : fallbackIdx;
}

function inferBlockLighting(envKind: number, areaName: string): LightingProfile {
  if (envKind <= 1) return 'outdoor';
  const upper = areaName.toUpperCase();
  if (
    upper.includes('MINE') ||
    upper.includes('CAVERN') ||
    upper.includes('DWARF') ||
    upper.includes('DWARVEN') ||
    upper.includes('CAVE')
  ) {
    return 'mine';
  }
  if (
    upper.includes('PORT') ||
    upper.includes('TOWN') ||
    upper.includes('CITY') ||
    upper.includes('VILLAGE') ||
    upper.includes('ATHANEUM') ||
    upper.includes('KINGDOM') ||
    upper.includes('KEEP') ||
    upper.includes('CASTLE') ||
    upper.includes('STRONGHOLD') ||
    upper.includes('ORDER') ||
    upper.includes('PEAK') ||
    upper.includes('PARIAH') ||
    upper.includes('NUMAGIK')
  ) {
    return 'town';
  }
  return 'dungeon';
}

function scanMagicSlices(sectionBuf: Buffer, magic: Buffer): Buffer[] {
  const positions: number[] = [];
  let pos = 0;
  while (pos <= sectionBuf.length - magic.length) {
    const idx = sectionBuf.indexOf(magic, pos);
    if (idx === -1) break;
    positions.push(idx);
    pos = idx + 1;
  }
  const slices: Buffer[] = [];
  for (let i = 0; i < positions.length; i++) {
    const start = positions[i];
    if (start === undefined) continue;
    const end = i + 1 < positions.length ? (positions[i + 1] ?? sectionBuf.length) : sectionBuf.length;
    slices.push(sectionBuf.subarray(start, end));
  }
  return slices;
}

/** Validates a `.CMF` v1.1 binary track and returns its parsed `CmfHeader`. */
export function validateCmfBuffer(buf: Buffer, label: string): CmfHeader {
  if (buf.length < 40 || !buf.subarray(0, 4).equals(CTMF_MAGIC)) {
    throw new Error(`${label}: missing CTMF header`);
  }
  const versionMinor = buf.readUInt8(4);
  const versionMajor = buf.readUInt8(5);
  if (versionMajor !== 1 || versionMinor !== 1) {
    throw new Error(`${label}: unexpected CMF version ${versionMajor}.${versionMinor}`);
  }
  const instrumentOffset = buf.readUInt16LE(6);
  const musicOffset = buf.readUInt16LE(8);
  const ticksPerQuarter = buf.readUInt16LE(10);
  const ticksPerSecond = buf.readUInt16LE(12);
  const instrumentCount = buf.readUInt16LE(36);
  const basicTempo = buf.readUInt16LE(38);

  if (
    instrumentOffset >= musicOffset ||
    musicOffset >= buf.length ||
    instrumentOffset + instrumentCount * 16 > musicOffset
  ) {
    throw new Error(
      `${label}: invalid CMF offsets (inst=${instrumentOffset}, count=${instrumentCount}, music=${musicOffset}, len=${buf.length})`,
    );
  }
  if (ticksPerQuarter <= 0 || ticksPerSecond <= 0) {
    throw new Error(`${label}: non-positive CMF timing (${ticksPerQuarter}, ${ticksPerSecond})`);
  }

  return {
    versionMajor,
    versionMinor,
    instrumentOffset,
    musicOffset,
    ticksPerQuarter,
    ticksPerSecond,
    instrumentCount,
    basicTempo,
  };
}

/** Pure-TS `.VOC` v1.10 Type-1 8-bit unsigned PCM decoder. */
export function decodeVocToPcm(
  buf: Buffer,
  label: string,
): { pcm: Uint8Array; sampleRate: number; durationMs: number } {
  if (buf.length < 26 || !buf.subarray(0, 20).equals(VOC_MAGIC)) {
    throw new Error(`${label}: missing Creative Voice File header`);
  }
  const headerSize = buf.readUInt16LE(20);
  const version = buf.readUInt16LE(22);
  const checksum = buf.readUInt16LE(24);
  const expectedChecksum = (~version + 0x1234) & 0xffff;
  if (checksum !== expectedChecksum) {
    throw new Error(
      `${label}: VOC header checksum mismatch (0x${checksum.toString(16)} !== 0x${expectedChecksum.toString(16)})`,
    );
  }

  const chunks: Uint8Array[] = [];
  let sampleRate = 0;
  let pos = headerSize;

  while (pos < buf.length) {
    const blockType = buf.readUInt8(pos);
    pos += 1;
    if (blockType === 0) {
      break; // Terminator
    }
    if (pos + 3 > buf.length) {
      throw new Error(`${label}: truncated VOC block header at ${pos}`);
    }
    const blockSize =
      buf.readUInt8(pos) | (buf.readUInt8(pos + 1) << 8) | (buf.readUInt8(pos + 2) << 16);
    pos += 3;
    if (pos + blockSize > buf.length) {
      throw new Error(`${label}: VOC block type ${blockType} exceeds buffer length`);
    }

    if (blockType === 1) {
      if (blockSize < 2) {
        throw new Error(`${label}: VOC Type-1 block too short (${blockSize})`);
      }
      const srByte = buf.readUInt8(pos);
      const codec = buf.readUInt8(pos + 1);
      if (codec !== 0) {
        throw new Error(`${label}: unsupported VOC codec ${codec} (expected 0 = 8-bit unsigned PCM)`);
      }
      const blockRate = Math.round(1_000_000 / (256 - srByte));
      if (sampleRate === 0) {
        sampleRate = blockRate;
      }
      chunks.push(buf.subarray(pos + 2, pos + blockSize));
    } else if (blockType === 2) {
      chunks.push(buf.subarray(pos, pos + blockSize));
    } else {
      throw new Error(`${label}: unexpected VOC block type ${blockType}`);
    }

    pos += blockSize;
  }

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  if (totalLen === 0 || sampleRate <= 0) {
    throw new Error(`${label}: VOC produced empty PCM (${totalLen} B, sr=${sampleRate})`);
  }

  const pcm = new Uint8Array(totalLen);
  let writeOff = 0;
  let minSample = 255;
  let maxSample = 0;
  for (const chunk of chunks) {
    pcm.set(chunk, writeOff);
    writeOff += chunk.length;
    for (let i = 0; i < chunk.length; i++) {
      const s = chunk[i] ?? 128;
      if (s < minSample) minSample = s;
      if (s > maxSample) maxSample = s;
    }
  }
  if (minSample === maxSample) {
    throw new Error(`${label}: VOC decoded to constant silent PCM (${minSample})`);
  }

  const durationMs = Math.max(1, Math.round((pcm.length * 1000) / sampleRate));
  return { pcm, sampleRate, durationMs };
}

/** Extracts Chapter 2 (`book2`) or Tyrants of Thaine (`book3`) into `<outDir>/<book>/` and `<outDir>/audio/`. */
export function extractYendor23(
  book: Yendor23BookId,
  archivePath: string,
  outDir: string,
): Yendor23ExtractResult {
  const zip = new AdmZip(archivePath);
  const isCh2 = book === 'book2';

  const worldBuf = readZipEntryCaseInsensitive(zip, 'world.dat');
  const picturesBuf = readZipEntryCaseInsensitive(zip, 'pictures.vga');
  let exeBuf: Buffer;
  if (isCh2) {
    const swEntry =
      findZipEntryCaseInsensitive(zip, 'Sw.exe') ?? findZipEntryCaseInsensitive(zip, 'sw1.exe');
    if (!swEntry) {
      throw new Error('Chapter 2 archive missing Sw.exe / sw1.exe');
    }
    exeBuf = swEntry.getData();
  } else {
    exeBuf = readZipEntryCaseInsensitive(zip, 'REGISTER.EXE');
  }

  // 1. Dynamic EXE discovery: WORLD.DAT master table & PIC_CATS
  const master = locateWorldMasterTable(exeBuf, worldBuf.length);
  const expectedOffsetsLen = isCh2 ? 34 : 37;
  if (master.offsets.length !== expectedOffsetsLen) {
    throw new Error(
      `${book}: expected ${expectedOffsetsLen} master table offsets, got ${master.offsets.length}`,
    );
  }
  const picCats = locatePicCats(exeBuf, picturesBuf.length);
  const totalPicCount = picCats.reduce((acc, c) => acc + c.count, 0);
  const expectedPicCount = isCh2 ? 1934 : 1895;
  if (totalPicCount !== expectedPicCount) {
    throw new Error(`${book}: expected ${expectedPicCount} PICTURES.VGA images, got ${totalPicCount}`);
  }

  // 2. VGA Palettes (6 Ch2 @ sec[12] / 7 Y3 @ sec[13])
  const palSecIdx = isCh2 ? 12 : 13;
  const palSec = getSection(worldBuf, master.offsets, palSecIdx);
  if (palSec.length % 768 !== 0) {
    throw new Error(`${book}: palette section size ${palSec.length} not multiple of 768`);
  }
  const palCount = palSec.length / 768;
  const expectedPalCount = isCh2 ? 6 : 7;
  if (palCount !== expectedPalCount) {
    throw new Error(`${book}: expected ${expectedPalCount} palettes, got ${palCount}`);
  }

  const palettes: VgaPalette[] = [];
  for (let p = 0; p < palCount; p++) {
    const entries: RgbTuple[] = [];
    const base = p * 768;
    for (let i = 0; i < 256; i++) {
      const r = scaleVga6Bit(palSec.readUInt8(base + i * 3));
      const g = scaleVga6Bit(palSec.readUInt8(base + i * 3 + 1));
      const b = scaleVga6Bit(palSec.readUInt8(base + i * 3 + 2));
      entries.push([r, g, b]);
    }
    palettes.push(entries);
  }
  const palette0 = palettes[0];
  const palette2 = palettes[2];
  if (!palette0 || !palette2) {
    throw new Error(`${book}: missing required palette[0] or palette[2]`);
  }
  const rawPal0 = Uint8Array.from(palSec.subarray(0, 768));
  const rawPal2 = Uint8Array.from(palSec.subarray(2 * 768, 3 * 768));

  const palettesRelPath = `${book}/palettes.json`;
  writeCanonicalJson(path.join(outDir, palettesRelPath), {
    book,
    count: palettes.length,
    masterPaletteIndex: 0,
    skyCyclePaletteIndex: 2,
    transparentIndex: 255,
    palettes,
  });

  // 3. Extract PICTURES.VGA cat[0] screens (318×198 individual PNGs) + cat[1..9] atlases
  const cat0 = picCats[0];
  if (!cat0 || cat0.width !== 318 || cat0.height !== 198) {
    throw new Error(`${book}: unexpected cat[0] dimensions ${cat0?.width}x${cat0?.height}`);
  }
  const screensMeta: Array<{
    index: number;
    id: string;
    path: string;
    width: number;
    height: number;
    paletteIndex: number;
    transparentOverlay: boolean;
  }> = [];

  for (let i = 0; i < cat0.count; i++) {
    const start = cat0.fileOffset + i * cat0.picSize;
    const blob = picturesBuf.subarray(start, start + cat0.picSize);
    let count255 = 0;
    for (let k = 0; k < blob.length; k++) {
      if (blob.readUInt8(k) === 255) count255 += 1;
    }
    const transparentOverlay = blob.readUInt8(0) === 255 && count255 / blob.length > 0.25;
    const paletteIndex = selectBestPaletteForScreen(
      blob,
      cat0.width,
      cat0.height,
      palettes,
      transparentOverlay,
    );
    const chosenPal = palettes[paletteIndex] ?? palette0;

    const png = new PNG({ width: cat0.width, height: cat0.height });
    for (let k = 0; k < blob.length; k++) {
      const px = blob.readUInt8(k);
      const outOff = k * 4;
      if (transparentOverlay && px === 255) {
        png.data[outOff] = 0;
        png.data[outOff + 1] = 0;
        png.data[outOff + 2] = 0;
        png.data[outOff + 3] = 0;
      } else {
        const rgb = chosenPal[px];
        if (!rgb) throw new Error(`Palette ${paletteIndex} missing index ${px}`);
        png.data[outOff] = rgb[0];
        png.data[outOff + 1] = rgb[1];
        png.data[outOff + 2] = rgb[2];
        png.data[outOff + 3] = 255;
      }
    }

    const screenId = `${book}_screen_${String(i).padStart(2, '0')}`;
    const screenRelPath = `${book}/screens/screen_${String(i).padStart(2, '0')}.png`;
    writeDeterministicPng(path.join(outDir, screenRelPath), png);
    screensMeta.push({
      index: i,
      id: screenId,
      path: screenRelPath,
      width: cat0.width,
      height: cat0.height,
      paletteIndex,
      transparentOverlay,
    });
  }

  const screensJsonRelPath = `${book}/screens/screens.json`;
  writeCanonicalJson(path.join(outDir, screensJsonRelPath), {
    book,
    count: screensMeta.length,
    width: cat0.width,
    height: cat0.height,
    screens: screensMeta,
  });

  // Pack cat[1..9] into <= 4096×4096 PNG atlases + .frames.json
  const atlases: Record<string, AtlasRef> = {};
  const font8x8Blobs: Buffer[] = [];

  for (let catIdx = 1; catIdx <= 9; catIdx++) {
    const desc = picCats[catIdx];
    const cfg = CAT_CONFIGS[catIdx];
    if (!desc || !cfg) {
      throw new Error(`${book}: missing descriptor/config for cat[${catIdx}]`);
    }

    const cols = Math.min(desc.count, Math.max(1, Math.floor(MAX_ATLAS_DIM / desc.width)));
    const rows = Math.ceil(desc.count / cols);
    const atlasWidth = cols * desc.width;
    const atlasHeight = rows * desc.height;
    if (atlasWidth > MAX_ATLAS_DIM || atlasHeight > MAX_ATLAS_DIM) {
      throw new Error(
        `${book} cat[${catIdx}] atlas ${atlasWidth}x${atlasHeight} exceeds ${MAX_ATLAS_DIM}x${MAX_ATLAS_DIM}`,
      );
    }

    const png = new PNG({ width: atlasWidth, height: atlasHeight });
    png.data.fill(0);
    if (!cfg.transparent255) {
      for (let a = 3; a < png.data.length; a += 4) {
        png.data[a] = 255;
      }
    }

    const frames: AtlasFrame[] = [];
    for (let i = 0; i < desc.count; i++) {
      const start = desc.fileOffset + i * desc.picSize;
      const blob = picturesBuf.subarray(start, start + desc.picSize);
      if (catIdx === 9) {
        font8x8Blobs.push(Buffer.from(blob));
      }

      const dstX = (i % cols) * desc.width;
      const dstY = Math.floor(i / cols) * desc.height;

      for (let y = 0; y < desc.height; y++) {
        for (let x = 0; x < desc.width; x++) {
          const px = blob.readUInt8(y * desc.width + x);
          const outOff = ((dstY + y) * atlasWidth + (dstX + x)) * 4;
          if (cfg.transparent255 && px === 255) {
            png.data[outOff] = 0;
            png.data[outOff + 1] = 0;
            png.data[outOff + 2] = 0;
            png.data[outOff + 3] = 0;
          } else {
            const rgb = palette0[px];
            if (!rgb) throw new Error(`palette0 missing index ${px}`);
            png.data[outOff] = rgb[0];
            png.data[outOff + 1] = rgb[1];
            png.data[outOff + 2] = rgb[2];
            png.data[outOff + 3] = 255;
          }
        }
      }

      frames.push({
        id: `${book}_cat${catIdx}_${String(i).padStart(3, '0')}`,
        x: dstX,
        y: dstY,
        w: desc.width,
        h: desc.height,
        category: cfg.atlasCategory,
        ...(cfg.transparent255 ? { transparentIndex: 255 } : {}),
      });
    }

    const imageRelPath = `${book}/atlases/${cfg.fileStem}.png`;
    const framesRelPath = `${book}/atlases/${cfg.fileStem}.frames.json`;
    writeDeterministicPng(path.join(outDir, imageRelPath), png);

    const descriptor: AtlasFramesDescriptor = {
      atlasWidth,
      atlasHeight,
      count: frames.length,
      tileWidth: desc.width,
      tileHeight: desc.height,
      frames,
    };
    writeCanonicalJson(path.join(outDir, framesRelPath), descriptor);
    atlases[cfg.key] = {
      imagePath: imageRelPath,
      framesPath: framesRelPath,
    };
  }

  // 4. Tyrants LOGO.PCX -> book3/screens/logo.png (640×480)
  let logoRelPath: string | undefined;
  if (!isCh2) {
    const logoPcx = readZipEntryCaseInsensitive(zip, 'LOGO.PCX');
    const embeddedLogo = getSection(worldBuf, master.offsets, 34);
    if (!logoPcx.equals(embeddedLogo)) {
      throw new Error('book3: LOGO.PCX does not match embedded WORLD.DAT sec[34]');
    }
    const logoPng = decodePcxV5ToPng(logoPcx);
    if (logoPng.width !== 640 || logoPng.height !== 480) {
      throw new Error(`book3: expected 640x480 LOGO.PCX, got ${logoPng.width}x${logoPng.height}`);
    }
    logoRelPath = 'book3/screens/logo.png';
    writeDeterministicPng(path.join(outDir, logoRelPath), logoPng);
  }

  // 5. Map Grid, Block Descriptors, Area Names, Music Bindings, Cell Changes & Special Cells
  const mapWidth = 800;
  const mapHeight = isCh2 ? 144 : 168;
  const blockCols = 20;
  const blockRows = isCh2 ? 6 : 7;
  const blockCount = blockCols * blockRows; // 120 or 140

  const gridSec = getSection(worldBuf, master.offsets, 0);
  if (gridSec.length !== mapWidth * mapHeight * 4) {
    throw new Error(`${book}: map grid section size ${gridSec.length} !== ${mapWidth * mapHeight * 4}`);
  }
  const gridBinRelPath = `${book}/maps/world.grid.bin`;
  writeBinaryFile(path.join(outDir, gridBinRelPath), gridSec);

  // Area names
  const areaSec = getSection(worldBuf, master.offsets, 2);
  const areaCount = areaSec.length / 20;
  const areas: string[] = [];
  for (let i = 0; i < areaCount; i++) {
    areas.push(readCStringLatin1(areaSec, i * 20, 20));
  }

  let hudAreas: Array<{ line1: string; line2: string }> | undefined;
  if (!isCh2) {
    const hudAreaSec = getSection(worldBuf, master.offsets, 3);
    const hudCount = hudAreaSec.length / 24;
    hudAreas = [];
    for (let i = 0; i < hudCount; i++) {
      hudAreas.push({
        line1: readCStringLatin1(hudAreaSec, i * 24, 12),
        line2: readCStringLatin1(hudAreaSec, i * 24 + 12, 12),
      });
    }
  }

  // Block music bindings
  const musicSec = getSection(worldBuf, master.offsets, isCh2 ? 3 : 4);
  const blockMusic: number[] = [];
  for (let i = 0; i < blockCount; i++) {
    blockMusic.push(musicSec.readUInt16LE(i * 2));
  }

  // Block descriptors
  const blockSec = getSection(worldBuf, master.offsets, 1);
  if (blockSec.length !== blockCount * 6) {
    throw new Error(`${book}: block descriptor section size ${blockSec.length} !== ${blockCount * 6}`);
  }
  const blocks: Array<{
    index: number;
    row: number;
    col: number;
    code: string;
    flags: number;
    envKind: number;
    areaIndex: number;
    areaName: string;
    lighting: LightingProfile;
    musicIndex: number;
  }> = [];
  for (let i = 0; i < blockCount; i++) {
    const off = i * 6;
    const code = blockSec.subarray(off, off + 2).toString('latin1').replace(/\0/g, '').trim();
    const flags = blockSec.readUInt16LE(off + 2);
    const w2 = blockSec.readUInt16LE(off + 4);
    const envKind = (w2 >>> 8) & 0xff;
    const areaIndex = w2 & 0xff;
    const areaName = areas[areaIndex] ?? '';
    blocks.push({
      index: i,
      row: Math.floor(i / blockCols),
      col: i % blockCols,
      code,
      flags,
      envKind,
      areaIndex,
      areaName,
      lighting: inferBlockLighting(envKind, areaName),
      musicIndex: blockMusic[i] ?? 0,
    });
  }

  // Dynamic cell changes
  const cellChangeSec = getSection(worldBuf, master.offsets, isCh2 ? 11 : 12);
  const cellChangeCount = cellChangeSec.length / 4;
  const cellChanges: Array<{ index: number; param0: number; param1: number }> = [];
  for (let i = 0; i < cellChangeCount; i++) {
    cellChanges.push({
      index: i,
      param0: cellChangeSec.readUInt16LE(i * 4),
      param1: cellChangeSec.readUInt16LE(i * 4 + 2),
    });
  }

  // Special-cell index (720 columns at x = c + 40)
  const specialSec = getSection(worldBuf, master.offsets, isCh2 ? 28 : 29);
  const specialCells: Array<{
    x: number;
    y: number;
    flags: number;
    param: number;
    inBounds: boolean;
  }> = [];
  for (let c = 0; c < 720; c++) {
    let off = specialSec.readUInt16LE(c * 2);
    while (off + 2 <= specialSec.length) {
      const y = specialSec.readUInt16LE(off);
      if (y === 0xffff) break;
      if (off + 6 > specialSec.length) break;
      const flags = specialSec.readUInt16LE(off + 2);
      const param = specialSec.readUInt16LE(off + 4);
      specialCells.push({
        x: c + 40,
        y,
        flags,
        param,
        inBounds: y < mapHeight,
      });
      off += 6;
    }
  }

  const worldMapJsonRelPath = `${book}/maps/world.json`;
  writeCanonicalJson(path.join(outDir, worldMapJsonRelPath), {
    book,
    mapId: `${book}:world`,
    width: mapWidth,
    height: mapHeight,
    blockWidth: 40,
    blockHeight: 24,
    blockCols,
    blockRows,
    blockCount,
    gridBinPath: gridBinRelPath,
    blocks,
    areas,
    ...(hudAreas ? { hudAreas } : {}),
    blockMusic,
    cellChangeCount: cellChanges.length,
    cellChanges,
    specialCellCount: specialCells.length,
    specialCells,
  });

  // 6. EXE Gameplay Tables (teleports, passwords, cellKinds, objectKinds)
  const cellKinds: Record<
    string,
    {
      id: number;
      floor: number;
      ceiling: number;
      wall: number;
      unk3: number;
      wallVariantOff: number;
      icon: number;
    }
  > = {};
  const objectKinds: Record<
    string,
    { id: number; picN: number; picS: number; picE: number; picW: number; icon: number }
  > = {};
  const teleports: Array<{
    id: number;
    destX: number;
    destY: number;
    facingBits: number;
    params: number[];
  }> = [];
  const passwords: Array<{ id: number; params: number[]; word: string }> = [];

  if (isCh2) {
    // Teleports @ master + 0x61C (187 × 16 B)
    const tpBase = master.exeOffset + 0x61c;
    for (let i = 0; i < 187; i++) {
      const off = tpBase + i * 16;
      const words: number[] = [];
      for (let w = 0; w < 8; w++) {
        words.push(exeBuf.readUInt16LE(off + w * 2));
      }
      teleports.push({
        id: i,
        destX: words[0] ?? 0,
        destY: words[1] ?? 0,
        facingBits: words[2] ?? 0,
        params: words.slice(3),
      });
    }

    // Passwords @ master + 0x11CC (20 × 22 B + 0xFFFF terminator)
    const pwBase = master.exeOffset + 0x11cc;
    for (let i = 0; i < 64; i++) {
      const off = pwBase + i * 22;
      if (exeBuf.readUInt16LE(off) === 0xffff) break;
      const params: number[] = [];
      for (let w = 0; w < 5; w++) {
        params.push(exeBuf.readUInt16LE(off + w * 2));
      }
      const word = readCStringLatin1(exeBuf, off + 10, 12);
      passwords.push({ id: i, params, word });
    }

    // Object Kinds @ master + 0x1386 (68 × 10 B)
    const objBase = master.exeOffset + 0x1386;
    for (let i = 0; i < 68; i++) {
      const off = objBase + i * 10;
      objectKinds[String(i)] = {
        id: i,
        picN: exeBuf.readUInt16LE(off),
        picS: exeBuf.readUInt16LE(off + 2),
        picE: exeBuf.readUInt16LE(off + 4),
        picW: exeBuf.readUInt16LE(off + 6),
        icon: exeBuf.readUInt16LE(off + 8),
      };
    }

    // Cell Kinds @ master + 0x1762 (58 × 12 B)
    const cellBase = master.exeOffset + 0x1762;
    for (let i = 0; i < 58; i++) {
      const off = cellBase + i * 12;
      cellKinds[String(i)] = {
        id: i,
        floor: exeBuf.readUInt16LE(off),
        ceiling: exeBuf.readUInt16LE(off + 2),
        wall: exeBuf.readUInt16LE(off + 4),
        unk3: exeBuf.readUInt16LE(off + 6),
        wallVariantOff: exeBuf.readUInt16LE(off + 8),
        icon: exeBuf.readUInt16LE(off + 10),
      };
    }
  } else {
    // Tyrants Teleports @ master + 0x912 (139 × 18 B = 9 × u16LE)
    const tpBase = master.exeOffset + 0x912;
    for (let i = 0; i < 139; i++) {
      const off = tpBase + i * 18;
      const words: number[] = [];
      for (let w = 0; w < 9; w++) {
        words.push(exeBuf.readUInt16LE(off + w * 2));
      }
      teleports.push({
        id: i,
        destX: words[0] ?? 0,
        destY: words[1] ?? 0,
        facingBits: words[2] ?? 0,
        params: words.slice(3),
      });
    }

    // Tyrants Passwords @ master + 0x12D8 (35 × 22 B + 0xFFFF terminator)
    const pwBase = master.exeOffset + 0x12d8;
    for (let i = 0; i < 64; i++) {
      const off = pwBase + i * 22;
      if (exeBuf.readUInt16LE(off) === 0xffff) break;
      const params: number[] = [];
      for (let w = 0; w < 5; w++) {
        params.push(exeBuf.readUInt16LE(off + w * 2));
      }
      const word = readCStringLatin1(exeBuf, off + 10, 12);
      passwords.push({ id: i, params, word });
    }

    // Tyrants Banded Object Kinds @ master + 0x1764 (4 bands of (u16LE dsOff, u16LE count))
    const objDirOff = master.exeOffset + 0x1764;
    const firstObjDsOff = exeBuf.readUInt16LE(objDirOff);
    // Band 0 data begins immediately after the 4 × 4-byte directory (16 bytes)
    const dsBase = objDirOff + 16 - firstObjDsOff;

    for (let band = 0; band < 4; band++) {
      const dsOff = exeBuf.readUInt16LE(objDirOff + band * 4);
      const count = exeBuf.readUInt16LE(objDirOff + band * 4 + 2);
      const bandFileOff = dsBase + dsOff;
      for (let i = 0; i < count; i++) {
        const id = band * 100 + i;
        const off = bandFileOff + i * 10;
        objectKinds[String(id)] = {
          id,
          picN: exeBuf.readUInt16LE(off),
          picS: exeBuf.readUInt16LE(off + 2),
          picE: exeBuf.readUInt16LE(off + 4),
          picW: exeBuf.readUInt16LE(off + 6),
          icon: exeBuf.readUInt16LE(off + 8),
        };
      }
    }

    // Tyrants Banded Cell Kinds @ DS + 2 (5 bands of (u16LE dsOff, u16LE count))
    const cellDirOff = dsBase + 2;
    for (let band = 0; band < 5; band++) {
      const dsOff = exeBuf.readUInt16LE(cellDirOff + band * 4);
      const count = exeBuf.readUInt16LE(cellDirOff + band * 4 + 2);
      const bandFileOff = dsBase + dsOff;
      for (let i = 0; i < count; i++) {
        const id = band * 100 + i;
        const off = bandFileOff + i * 12;
        cellKinds[String(id)] = {
          id,
          floor: exeBuf.readUInt16LE(off),
          ceiling: exeBuf.readUInt16LE(off + 2),
          wall: exeBuf.readUInt16LE(off + 4),
          unk3: exeBuf.readUInt16LE(off + 6),
          wallVariantOff: exeBuf.readUInt16LE(off + 8),
          icon: exeBuf.readUInt16LE(off + 10),
        };
      }
    }
  }

  // Verify 100% map cellKind and objectId coverage against extracted EXE tables
  for (let i = 0; i < mapWidth * mapHeight; i++) {
    const cellKind = gridSec.readUInt16LE(i * 4);
    const objId = gridSec.readUInt16LE(i * 4 + 2) & 0x0fff;
    if (!cellKinds[String(cellKind)]) {
      throw new Error(`${book}: map references unknown cellKind ${cellKind}`);
    }
    if (!objectKinds[String(objId)]) {
      throw new Error(`${book}: map references unknown objectId ${objId}`);
    }
  }

  const worldTablesRelPath = `${book}/data/world-tables.json`;
  writeCanonicalJson(path.join(outDir, worldTablesRelPath), {
    book,
    cellKindCount: Object.keys(cellKinds).length,
    objectKindCount: Object.keys(objectKinds).length,
    teleportCount: teleports.length,
    passwordCount: passwords.length,
    cellKinds,
    objectKinds,
    teleports,
    passwords,
  });

  // 7. Enemies (106 B, [0] dummy, [1..N] real, 4×4B BE packed BCD rewards)
  const enemySec = getSection(worldBuf, master.offsets, isCh2 ? 29 : 30);
  if (enemySec.length % 106 !== 0) {
    throw new Error(`${book}: enemy section size ${enemySec.length} not multiple of 106`);
  }
  const rawEnemyCount = enemySec.length / 106;
  const cat2Count = picCats[2]?.count ?? 0;
  const cat3Count = picCats[3]?.count ?? 0;
  const enemies: ExtractedEnemyRecord[] = [];

  for (let i = 1; i < rawEnemyCount; i++) {
    const r = enemySec.subarray(i * 106, (i + 1) * 106);
    const name = readCStringLatin1(r, 0, 13);
    const subtitle = readCStringLatin1(r, 13, 13);
    const startFrameOffset = r.readUInt16LE(26);
    const animFlags = r.readUInt8(96);
    const spriteCategory: 2 | 3 = (animFlags & 1) !== 0 ? 3 : 2;
    const catLimit = spriteCategory === 3 ? cat3Count : cat2Count;
    if (startFrameOffset + 10 > catLimit) {
      throw new Error(
        `${book}: enemy[${i}] "${name}" frames ${startFrameOffset}..${startFrameOffset + 9} exceed cat[${spriteCategory}] count ${catLimit}`,
      );
    }

    const idleNibble = (animFlags >>> 4) & 0x0f;
    const idleMode: MonsterIdleMode =
      idleNibble === 1 ? 'pingPong' : idleNibble === 2 ? 'loop' : 'static';

    enemies.push({
      index: i,
      name,
      subtitle,
      spriteCategory,
      startFrameOffset,
      paletteOrSize: r.readUInt16LE(28),
      health: r.readUInt16LE(30),
      accuracy: r.readUInt16LE(34),
      dexterity: r.readUInt16LE(36),
      absorption: r.readUInt16LE(38),
      damage: r.readUInt16LE(40),
      attackSndIndex: r.readUInt16LE(42),
      projectileImage: r.readUInt16LE(46),
      projectileSndIndex: r.readUInt16LE(48),
      rangedAcc: r.readUInt16LE(50),
      rangedDam: r.readUInt16LE(52),
      specialAttack1: r.readUInt16LE(60),
      projectileAttackType: r.readUInt16LE(62),
      gold: decodePackedBcd4BE(r, 76),
      ore: decodePackedBcd4BE(r, 80),
      nuore: decodePackedBcd4BE(r, 84),
      experience: decodePackedBcd4BE(r, 88),
      idleMode,
      immobile: (r.readUInt8(98) & 0x02) !== 0,
      translucent: (r.readUInt8(99) & 0x80) !== 0,
      immunityBitmask: r.readUInt16LE(100),
      resistanceBitmask: r.readUInt8(103),
    });
  }

  const enemiesRelPath = `${book}/data/enemies.json`;
  writeCanonicalJson(path.join(outDir, enemiesRelPath), {
    book,
    count: enemies.length,
    enemies,
  });

  // 8. Spells (80 B each)
  const spellSec = getSection(worldBuf, master.offsets, isCh2 ? 31 : 32);
  if (spellSec.length % 80 !== 0) {
    throw new Error(`${book}: spell section size ${spellSec.length} not multiple of 80`);
  }
  const spellSlots = spellSec.length / 80;
  const spells: Array<{
    id: number;
    name: string;
    level: number;
    mpCost: number;
    nuoreCost: number;
    schoolOrTarget: number;
    rawWords: number[];
  }> = [];
  for (let i = 0; i < spellSlots; i++) {
    const off = i * 80;
    const name = readCStringLatin1(spellSec, off, 22);
    if (!name) continue;
    const rawWords: number[] = [];
    for (let w = 0; w < 29; w++) {
      rawWords.push(spellSec.readUInt16LE(off + 22 + w * 2));
    }
    spells.push({
      id: i,
      name,
      level: rawWords[0] ?? 0,
      mpCost: rawWords[1] ?? 0,
      nuoreCost: rawWords[2] ?? 0,
      schoolOrTarget: rawWords[3] ?? 0,
      rawWords,
    });
  }

  const spellsRelPath = `${book}/data/spells.json`;
  writeCanonicalJson(path.join(outDir, spellsRelPath), {
    book,
    count: spells.length,
    spells,
  });

  // 9. Items (58 B each; Ch2 combines sec[4] + sec[5], Y3 uses sec[5])
  const itemBuf = isCh2
    ? Buffer.concat([
        getSection(worldBuf, master.offsets, 4),
        getSection(worldBuf, master.offsets, 5),
      ])
    : getSection(worldBuf, master.offsets, 5);
  if (itemBuf.length % 58 !== 0) {
    throw new Error(`${book}: item section size ${itemBuf.length} not multiple of 58`);
  }
  const rawItemSlots = itemBuf.length / 58;
  const items: Array<{
    id: number;
    name: string;
    nameLines: [string, string, string];
    price: number;
    iconId: number;
    headerBytes: number[];
  }> = [];
  for (let i = 0; i < rawItemSlots; i++) {
    const off = i * 58;
    const s1 = readCStringLatin1(itemBuf, off + 19, 13);
    const s2 = readCStringLatin1(itemBuf, off + 32, 13);
    const s3 = readCStringLatin1(itemBuf, off + 45, 13);
    const name = [s1, s2, s3].filter((s) => s.length > 0).join(' ').trim();
    // Skip blank placeholders and DOS slack garbage in trailing sec[5] slots (e.g. Ch2 slot #744)
    if (!name || /[^\x20-\x7e]/.test(name)) continue;
    const headerBytes: number[] = [];
    for (let b = 0; b < 19; b++) {
      headerBytes.push(itemBuf.readUInt8(off + b));
    }
    items.push({
      id: i,
      name,
      nameLines: [s1, s2, s3],
      price: itemBuf.readUInt16LE(off),
      iconId: itemBuf.readUInt16LE(off + 8),
      headerBytes,
    });
  }

  const itemsRelPath = `${book}/data/items.json`;
  writeCanonicalJson(path.join(outDir, itemsRelPath), {
    book,
    count: items.length,
    items,
  });

  // 10. Chests (26 B = 13 × u16LE)
  const chestSec = getSection(worldBuf, master.offsets, isCh2 ? 10 : 11);
  if (chestSec.length % 26 !== 0) {
    throw new Error(`${book}: chest section size ${chestSec.length} not multiple of 26`);
  }
  const chestCount = chestSec.length / 26;
  const chests: Array<{
    id: number;
    flags: number;
    lock: number;
    itemIds: number[];
    gold: number;
    ore: number;
    nuore: number;
  }> = [];
  for (let i = 0; i < chestCount; i++) {
    const off = i * 26;
    const w: number[] = [];
    for (let k = 0; k < 13; k++) {
      w.push(chestSec.readUInt16LE(off + k * 2));
    }
    chests.push({
      id: i,
      flags: w[0] ?? 0,
      lock: w[1] ?? 0,
      itemIds: w.slice(2, 10),
      gold: w[10] ?? 0,
      ore: w[11] ?? 0,
      nuore: w[12] ?? 0,
    });
  }

  const chestsRelPath = `${book}/data/chests.json`;
  writeCanonicalJson(path.join(outDir, chestsRelPath), {
    book,
    count: chests.length,
    chests,
  });

  // 11. NPCs (40 B = 20 × u16LE)
  const npcSec = getSection(worldBuf, master.offsets, isCh2 ? 21 : 22);
  if (npcSec.length % 40 !== 0) {
    throw new Error(`${book}: NPC section size ${npcSec.length} not multiple of 40`);
  }
  const npcCount = npcSec.length / 40;
  const npcs: Array<{
    id: number;
    portraitId: number;
    serviceFlags: number;
    ruleCount: number;
    textLineCount: number;
    firstRuleIndex: number;
    firstTextLineIndex: number;
    params: number[];
  }> = [];
  for (let i = 0; i < npcCount; i++) {
    const off = i * 40;
    const w: number[] = [];
    for (let k = 0; k < 20; k++) {
      w.push(npcSec.readUInt16LE(off + k * 2));
    }
    npcs.push({
      id: i,
      portraitId: w[0] ?? 0,
      serviceFlags: w[1] ?? 0,
      ruleCount: w[2] ?? 0,
      textLineCount: w[3] ?? 0,
      firstRuleIndex: w[4] ?? 0,
      firstTextLineIndex: w[5] ?? 0,
      params: w.slice(6),
    });
  }

  const npcsRelPath = `${book}/data/npcs.json`;
  writeCanonicalJson(path.join(outDir, npcsRelPath), {
    book,
    count: npcs.length,
    npcs,
  });

  // 12. Conversations (keyword rules + 34-B text lines)
  const convoRuleStride = isCh2 ? 58 : 60;
  const convoRuleBuf = Buffer.concat([
    getSection(worldBuf, master.offsets, isCh2 ? 22 : 23),
    getSection(worldBuf, master.offsets, isCh2 ? 23 : 24),
  ]);
  if (convoRuleBuf.length % convoRuleStride !== 0) {
    throw new Error(
      `${book}: convo rule size ${convoRuleBuf.length} not multiple of ${convoRuleStride}`,
    );
  }
  const ruleCount = convoRuleBuf.length / convoRuleStride;
  const rules: Array<{
    id: number;
    keyword: string;
    textLineOffset: number;
    lineCount: number;
    params: number[];
  }> = [];
  const keywordLen = isCh2 ? 14 : 16;
  const textOffPos = isCh2 ? 18 : 20;
  const lineCountPos = isCh2 ? 20 : 22;

  for (let i = 0; i < ruleCount; i++) {
    const off = i * convoRuleStride;
    const keyword = readCStringLatin1(convoRuleBuf, off, keywordLen);
    const rawTextByteOff = convoRuleBuf.readUInt16LE(off + textOffPos);
    const lineCount = convoRuleBuf.readUInt16LE(off + lineCountPos);
    const params: number[] = [];
    for (let p = lineCountPos + 2; p + 2 <= convoRuleStride; p += 2) {
      params.push(convoRuleBuf.readUInt16LE(off + p));
    }
    rules.push({
      id: i,
      keyword,
      textLineOffset: Math.floor(rawTextByteOff / 34),
      lineCount,
      params,
    });
  }

  const textBuf = Buffer.concat([
    getSection(worldBuf, master.offsets, isCh2 ? 24 : 25),
    getSection(worldBuf, master.offsets, isCh2 ? 25 : 26),
    getSection(worldBuf, master.offsets, isCh2 ? 26 : 27),
  ]);
  if (textBuf.length % 34 !== 0) {
    throw new Error(`${book}: convo text size ${textBuf.length} not multiple of 34`);
  }
  const textLineCount = textBuf.length / 34;
  const textLines: string[] = [];
  for (let i = 0; i < textLineCount; i++) {
    textLines.push(readCStringLatin1(textBuf, i * 34, 34));
  }

  const convosRelPath = `${book}/data/convos.json`;
  writeCanonicalJson(path.join(outDir, convosRelPath), {
    book,
    count: rules.length,
    ruleStride: convoRuleStride,
    ruleCount: rules.length,
    textLineCount: textLines.length,
    rules,
    textLines,
  });

  // 13. Pre-built Roster (10 × 500 B)
  const rosterSec = getSection(worldBuf, master.offsets, isCh2 ? 32 : 33);
  if (rosterSec.length !== 5000) {
    throw new Error(`${book}: expected 5000 B roster section, got ${rosterSec.length}`);
  }
  const rosterSlots: Array<{ slot: number; label: string; rawBase64: string }> = [];
  for (let i = 0; i < 10; i++) {
    const slice = rosterSec.subarray(i * 500, (i + 1) * 500);
    rosterSlots.push({
      slot: i,
      label: readCStringLatin1(slice, 0, 24),
      rawBase64: slice.toString('base64'),
    });
  }
  const rosterRelPath = `${book}/data/roster.json`;
  writeCanonicalJson(path.join(outDir, rosterRelPath), {
    book,
    count: rosterSlots.length,
    partyName: rosterSlots[0]?.label ?? '',
    slots: rosterSlots,
  });

  // 14. Encounter Spawn Table (2,500 Ch2 / 5,000 Y3 × u16LE)
  const encSec = getSection(worldBuf, master.offsets, isCh2 ? 30 : 31);
  const encCount = encSec.length / 2;
  const encounters: number[] = [];
  for (let i = 0; i < encCount; i++) {
    encounters.push(encSec.readUInt16LE(i * 2));
  }
  const encountersRelPath = `${book}/data/encounters.json`;
  writeCanonicalJson(path.join(outDir, encountersRelPath), {
    book,
    count: encounters.length,
    entries: encounters,
  });

  // 15. Audio: .CMF v1.1 tracks (21 Ch2 / 24 Y3)
  const cmfSec = getSection(worldBuf, master.offsets, isCh2 ? 14 : 15);
  const cmfBlobs = scanMagicSlices(cmfSec, CTMF_MAGIC);
  const expectedCmfCount = isCh2 ? 21 : 24;
  if (cmfBlobs.length !== expectedCmfCount) {
    throw new Error(`${book}: expected ${expectedCmfCount} CMF tracks, found ${cmfBlobs.length}`);
  }

  const cmfEntries: CmfManifestEntry[] = [];
  for (let i = 0; i < cmfBlobs.length; i++) {
    const blob = cmfBlobs[i];
    if (!blob) continue;
    const id = `${book}_track_${String(i).padStart(2, '0')}`;
    validateCmfBuffer(blob, id);
    const relPath = `audio/cmf/${id}.cmf`;
    writeBinaryFile(path.join(outDir, relPath), blob);
    cmfEntries.push({
      id,
      book,
      index: i,
      path: relPath,
      bytes: blob.length,
      sha256: sha256Buffer(blob),
    });
  }

  // 16. Audio: .VOC v1.10 -> 44-byte RIFF WAVE PCM (80 Ch2 / 141 Y3)
  const vocSec = getSection(worldBuf, master.offsets, isCh2 ? 15 : 16);
  const vocBlobs = scanMagicSlices(vocSec, VOC_MAGIC);
  const expectedVocCount = isCh2 ? 80 : 141;
  if (vocBlobs.length !== expectedVocCount) {
    throw new Error(`${book}: expected ${expectedVocCount} VOC clips, found ${vocBlobs.length}`);
  }

  const sfxEntries: SfxManifestEntry[] = [];
  for (let i = 0; i < vocBlobs.length; i++) {
    const blob = vocBlobs[i];
    if (!blob) continue;
    const id = `${book}_sfx_${String(i).padStart(3, '0')}`;
    const { pcm, sampleRate, durationMs } = decodeVocToPcm(blob, id);
    const wavBuf = encodeWav8BitMono(pcm, sampleRate);
    const relPath = `audio/sfx/${id}.wav`;
    writeBinaryFile(path.join(outDir, relPath), wavBuf);
    sfxEntries.push({
      id,
      book,
      index: i,
      path: relPath,
      sampleRate,
      durationMs,
      sha256: sha256Buffer(wavBuf),
    });
  }

  const dataPaths: Record<string, string> = {
    chests: chestsRelPath,
    convos: convosRelPath,
    encounters: encountersRelPath,
    enemies: enemiesRelPath,
    items: itemsRelPath,
    npcs: npcsRelPath,
    roster: rosterRelPath,
    screens: screensJsonRelPath,
    spells: spellsRelPath,
    worldTables: worldTablesRelPath,
  };
  if (logoRelPath) {
    dataPaths.logo = logoRelPath;
  }

  const manifest: BookManifest = {
    title: isCh2
      ? 'Yendorian Tales: Book I — Chapter 2'
      : 'Yendorian Tales: The Tyrants of Thaine',
    maps: [
      {
        id: `${book}:world`,
        label: isCh2 ? 'Lost Isles of Yendor (120 Blocks)' : 'Realm of Thaine (140 Blocks)',
        width: mapWidth,
        height: mapHeight,
        path: worldMapJsonRelPath,
        lighting: 'outdoor',
      },
    ],
    palettesPath: palettesRelPath,
    atlases,
    dataPaths,
  };

  return {
    book,
    manifest,
    cmf: cmfEntries,
    sfx: sfxEntries,
    palette0,
    palette2,
    rawPal0,
    rawPal2,
    font8x8Blobs,
    totalPicCount,
    screenCount: screensMeta.length,
    enemyCount: enemies.length,
    spellCount: spells.length,
    itemCount: items.length,
    chestCount: chests.length,
    npcCount: npcs.length,
  };
}
