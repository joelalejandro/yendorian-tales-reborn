/**
 * DOS Archive Fetcher, Cache Manager & Case-Insensitive ZIP Reader.
 *
 * Seeds `.cache/dos-orig/` from local verified scratch copies or remote archive URLs,
 * validates exact SHA-256 digests, explicitly ignores proprietary Borland/Webfoot DOS SFX
 * installers (`yendor2.zip`, `yendor2.exe`, `Yendor3-full.exe`), and provides case-insensitive
 * ZIP entry lookup across flat (`yendor1.zip`) and prefixed (`y2_unpacked.zip`, `yendor3.zip`)
 * archives.
 */

import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type { BookId } from '../../src/engine/types.js';
import { asciiCompare, sha256Buffer, sha256File } from './io-utils.js';

export interface ArchiveSpec {
  readonly book: BookId;
  readonly cacheFilename: string;
  readonly scratchFilename: string;
  readonly downloadUrl: string;
  readonly expectedSha256: string;
  readonly expectedBytes: number;
}

export interface ResolvedArchive {
  readonly book: BookId;
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly source: 'cache' | 'scratch' | 'remote';
}

export interface FetchSourceOptions {
  cacheDir?: string;
  scratchDir?: string;
  offlineOnly?: boolean;
}

export const DEFAULT_SCRATCH_DIR =
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/96989f44-50e6-4719-825c-66bdfdf52153/scratch';

export const ARCHIVE_SPECS: Readonly<Record<BookId, ArchiveSpec>> = Object.freeze({
  book1: {
    book: 'book1',
    cacheFilename: 'yendor1.zip',
    scratchFilename: 'yendor1.zip',
    downloadUrl: 'https://dosgames.com/files/DOSBOX_YENDOR.ZIP',
    expectedSha256: 'b7bdb92a0720054774faeae179e295a3d8b08da158e28eba020546994bba1569',
    expectedBytes: 1_349_965,
  },
  book2: {
    book: 'book2',
    cacheFilename: 'y2_unpacked.zip',
    scratchFilename: 'y2_unpacked.zip',
    downloadUrl:
      'https://archive.org/download/msdos_Yendorian_Tales_Book1_-_Chapter_2_1996/Yendorian_Tales_Book1_-_Chapter_2_1996.zip',
    expectedSha256: '48115fbb5974fa92effaf2b49e7a099f3093522e64953c908291fe2f7c9f27a7',
    expectedBytes: 2_144_547,
  },
  book3: {
    book: 'book3',
    cacheFilename: 'yendor3.zip',
    scratchFilename: 'yendor3.zip',
    downloadUrl:
      'https://archive.org/download/msdos_Yendorian_Tales_-_The_Tyrants_of_Thaine_1997/Yendorian_Tales_-_The_Tyrants_of_Thaine_1997.zip',
    expectedSha256: '07f064a5ff19eb844c16e34fd47cadf394296636c169337f0b3760c078fbd04c',
    expectedBytes: 8_563_783,
  },
});

/** Proprietary Borland/Webfoot DOS SFX installers — MUST always be ignored. */
export const IGNORED_ARCHIVE_BASENAMES: ReadonlySet<string> = new Set([
  'yendor2.zip',
  'yendor2.exe',
  'yendor3-full.exe',
]);

function parseFlagValue(argv: readonly string[], flagName: string): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg === flagName) {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error(`Flag ${flagName} requires a value`);
      }
      return next;
    }
    if (arg.startsWith(`${flagName}=`)) {
      const val = arg.slice(flagName.length + 1);
      if (!val) {
        throw new Error(`Flag ${flagName} requires a non-empty value`);
      }
      return val;
    }
  }
  return undefined;
}

/** Resolves extraction output directory from CLI `--out`, `YENDOR_EXTRACT_OUT`, or `<repoRoot>/public/assets`. */
export function resolveExtractOutputDir(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  repoRoot: string = process.cwd(),
): string {
  const fromCli = parseFlagValue(argv, '--out');
  if (fromCli) {
    return path.resolve(repoRoot, fromCli);
  }
  const fromEnv = env.YENDOR_EXTRACT_OUT?.trim();
  if (fromEnv) {
    return path.resolve(repoRoot, fromEnv);
  }
  return path.resolve(repoRoot, 'public/assets');
}

/** Resolves DOS archive cache directory from CLI `--cache`, `YENDOR_CACHE_DIR`, or `<repoRoot>/.cache/dos-orig`. */
export function resolveCacheDir(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  repoRoot: string = process.cwd(),
): string {
  const fromCli = parseFlagValue(argv, '--cache');
  if (fromCli) {
    return path.resolve(repoRoot, fromCli);
  }
  const fromEnv = env.YENDOR_CACHE_DIR?.trim();
  if (fromEnv) {
    return path.resolve(repoRoot, fromEnv);
  }
  return path.resolve(repoRoot, '.cache/dos-orig');
}

/** Normalizes a ZIP internal path to lowercase POSIX without leading `./` or `/`. */
export function normalizeZipPath(p: string): string {
  return p
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '')
    .toLowerCase();
}

/** Returns true if a ZIP entry or filename refers to an ignored DOS SFX installer. */
export function isIgnoredArchiveEntry(entryName: string): boolean {
  const base = path.posix.basename(normalizeZipPath(entryName));
  return IGNORED_ARCHIVE_BASENAMES.has(base);
}

/** Lists all non-directory, non-ignored entries sorted deterministically by normalized path. */
export function listZipEntriesFiltered(zip: AdmZip): AdmZip.IZipEntry[] {
  return zip
    .getEntries()
    .filter((entry) => !entry.isDirectory && !isIgnoredArchiveEntry(entry.entryName))
    .sort((a, b) => asciiCompare(normalizeZipPath(a.entryName), normalizeZipPath(b.entryName)));
}

/**
 * Case-insensitive ZIP entry lookup supporting both flat archives (`WORLD.DAT`, `SAVEGAME.A/NPC.DAT`)
 * and top-level prefixed archives (`yendor2/world.dat`, `yendor3/WORLD.DAT`).
 */
export function findZipEntryCaseInsensitive(
  zip: AdmZip,
  targetPath: string,
): AdmZip.IZipEntry | null {
  const want = normalizeZipPath(targetPath);
  if (isIgnoredArchiveEntry(want)) {
    return null;
  }
  const entries = listZipEntriesFiltered(zip);
  // 1. Exact normalized match
  for (const entry of entries) {
    if (normalizeZipPath(entry.entryName) === want) {
      return entry;
    }
  }
  // 2. Path-suffix match (`<prefix>/<want>`)
  const suffix = `/${want}`;
  for (const entry of entries) {
    if (normalizeZipPath(entry.entryName).endsWith(suffix)) {
      return entry;
    }
  }
  return null;
}

/** Reads a required file from a ZIP archive using case-insensitive path matching. */
export function readZipEntryCaseInsensitive(zip: AdmZip, targetPath: string): Buffer {
  const entry = findZipEntryCaseInsensitive(zip, targetPath);
  if (!entry) {
    const available = listZipEntriesFiltered(zip)
      .map((e) => e.entryName)
      .join(', ');
    throw new Error(`Archive missing required file "${targetPath}". Available: [${available}]`);
  }
  return entry.getData();
}

function atomicCopyFile(srcPath: string, dstPath: string): void {
  const tmpPath = `${dstPath}.tmp.${process.pid}`;
  fs.copyFileSync(srcPath, tmpPath);
  fs.renameSync(tmpPath, dstPath);
}

function atomicWriteBuffer(buf: Buffer, dstPath: string): void {
  const tmpPath = `${dstPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, buf);
  fs.renameSync(tmpPath, dstPath);
}

/** Ensures a single book's DOS archive is present and SHA-256 verified in `cacheDir`. */
export async function ensureSourceArchive(
  book: BookId,
  opts: FetchSourceOptions = {},
): Promise<ResolvedArchive> {
  const spec = ARCHIVE_SPECS[book];
  const cacheDir = opts.cacheDir ?? resolveCacheDir();
  const scratchDir = opts.scratchDir ?? process.env.YENDOR_SCRATCH_DIR ?? DEFAULT_SCRATCH_DIR;

  fs.mkdirSync(cacheDir, { recursive: true });
  const cachePath = path.join(cacheDir, spec.cacheFilename);

  // 1. Check cache
  if (fs.existsSync(cachePath)) {
    const digest = sha256File(cachePath);
    const stat = fs.statSync(cachePath);
    if (digest === spec.expectedSha256 && stat.size === spec.expectedBytes) {
      return {
        book,
        path: cachePath,
        sha256: digest,
        bytes: stat.size,
        source: 'cache',
      };
    }
  }

  // 2. Check local verified scratch cache
  const scratchPath = path.join(scratchDir, spec.scratchFilename);
  if (fs.existsSync(scratchPath)) {
    const digest = sha256File(scratchPath);
    const stat = fs.statSync(scratchPath);
    if (digest === spec.expectedSha256 && stat.size === spec.expectedBytes) {
      atomicCopyFile(scratchPath, cachePath);
      return {
        book,
        path: cachePath,
        sha256: digest,
        bytes: stat.size,
        source: 'scratch',
      };
    }
  }

  // 3. Remote fetch fallback
  if (opts.offlineOnly) {
    throw new Error(
      `Source archive for ${book} (${spec.cacheFilename}) not found in cache (${cacheDir}) or scratch (${scratchDir}) and offlineOnly is enabled.`,
    );
  }

  const res = await fetch(spec.downloadUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${spec.downloadUrl}: HTTP ${res.status} ${res.statusText}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const digest = sha256Buffer(buf);
  if (digest !== spec.expectedSha256 || buf.length !== spec.expectedBytes) {
    throw new Error(
      `SHA-256 / size mismatch for ${book} downloaded from ${spec.downloadUrl}: got ${digest} (${buf.length} B), expected ${spec.expectedSha256} (${spec.expectedBytes} B)`,
    );
  }
  atomicWriteBuffer(buf, cachePath);
  return {
    book,
    path: cachePath,
    sha256: digest,
    bytes: buf.length,
    source: 'remote',
  };
}

/** Ensures all three books' DOS archives are present and verified in `cacheDir`. */
export async function ensureAllSourceArchives(
  opts: FetchSourceOptions = {},
): Promise<Record<BookId, ResolvedArchive>> {
  const book1 = await ensureSourceArchive('book1', opts);
  const book2 = await ensureSourceArchive('book2', opts);
  const book3 = await ensureSourceArchive('book3', opts);
  return { book1, book2, book3 };
}
