/**
 * Shared pure-TypeScript deterministic I/O, hashing, PNG, and canonical JSON utilities
 * for the offline Yendorian Tales DOS asset extraction pipeline.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { AtlasFrame } from '../../src/engine/types.js';

export type RgbTuple = readonly [number, number, number];
export type VgaPalette = readonly RgbTuple[];

/**
 * Uniform atlas frame descriptor schema emitted beside every atlas PNG as `.frames.json`.
 */
export interface AtlasFramesDescriptor {
  atlasWidth: number;
  atlasHeight: number;
  count: number;
  tileWidth?: number;
  tileHeight?: number;
  sheetIndex?: number;
  frames: AtlasFrame[];
}

/** Deterministic ASCII lexicographical comparison (never locale-dependent). */
export function asciiCompare(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Recursively sorts plain object keys in ASCII order while preserving array order.
 */
export function sortObjectKeysDeep<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sortObjectKeysDeep(item)) as unknown as T;
  }
  const src = value as Record<string, unknown>;
  const sortedKeys = Object.keys(src).sort(asciiCompare);
  const dst: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    const val = src[key];
    if (val !== undefined) {
      dst[key] = sortObjectKeysDeep(val);
    }
  }
  return dst as T;
}

/** Ensures parent directory exists for a target file path. */
export function ensureParentDir(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

/** Writes canonical UTF-8 LF-only pretty JSON with deterministically sorted object keys. */
export function writeCanonicalJson(filePath: string, data: unknown): Buffer {
  ensureParentDir(filePath);
  const text = `${JSON.stringify(sortObjectKeysDeep(data), null, 2)}\n`;
  const buf = Buffer.from(text, 'utf8');
  fs.writeFileSync(filePath, buf);
  return buf;
}

/** Encodes a `PNG` instance deterministically as RGBA8 (`colorType: 6, bitDepth: 8, deflateLevel: 9`). */
export function encodeDeterministicPng(png: PNG): Buffer {
  return PNG.sync.write(png, {
    colorType: 6,
    bitDepth: 8,
    deflateLevel: 9,
  });
}

/** Writes a deterministic RGBA8 PNG file and returns the exact written buffer. */
export function writeDeterministicPng(filePath: string, png: PNG): Buffer {
  ensureParentDir(filePath);
  const buf = encodeDeterministicPng(png);
  fs.writeFileSync(filePath, buf);
  return buf;
}

/** Writes raw binary data, creating parent directories as needed. */
export function writeBinaryFile(filePath: string, data: Buffer | Uint8Array): void {
  ensureParentDir(filePath);
  fs.writeFileSync(filePath, data);
}

/** Computes lowercase hex SHA-256 of a Buffer or Uint8Array. */
export function sha256Buffer(data: Buffer | Uint8Array): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** Computes lowercase hex SHA-256 of a file on disk. */
export function sha256File(filePath: string): string {
  return sha256Buffer(fs.readFileSync(filePath));
}

/** Converts an absolute path under `rootDir` into a normalized relative POSIX path. */
export function toPosixRelPath(rootDir: string, absPath: string): string {
  const rel = path.relative(rootDir, absPath).split(path.sep).join('/');
  if (rel.startsWith('/') || rel.startsWith('..')) {
    throw new Error(`Path ${absPath} escapes root ${rootDir}: ${rel}`);
  }
  return rel;
}

/** PNG 8-byte signature magic. */
export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Parses width and height from a PNG IHDR chunk, validating signature and length. */
export function readPngDimensions(buf: Buffer): { width: number; height: number } {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG signature');
  }
  const ihdrType = buf.subarray(12, 16).toString('ascii');
  if (ihdrType !== 'IHDR') {
    throw new Error(`Expected IHDR chunk, got ${ihdrType}`);
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { width, height };
}

/** Reads a Latin-1 null-terminated string from a Buffer slice, stripping control chars and outer whitespace. */
export function readCStringLatin1(buf: Buffer, offset: number, maxLen: number): string {
  const end = Math.min(buf.length, offset + maxLen);
  let nul = offset;
  while (nul < end && buf.readUInt8(nul) !== 0) {
    nul += 1;
  }
  return buf.subarray(offset, nul).toString('latin1').trim();
}

/** Recursively walks a directory and returns all file paths sorted in deterministic ASCII order. */
export function walkFilesSorted(rootDir: string): string[] {
  const results: string[] = [];
  function visit(dir: string): void {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => asciiCompare(a.name, b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile()) {
        results.push(full);
      }
    }
  }
  visit(rootDir);
  return results;
}
