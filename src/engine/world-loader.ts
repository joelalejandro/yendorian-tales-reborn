import {
  CELL_KINDS,
  FACING_VECTORS,
  ORE_TYPES,
  RAIL_SHAPES,
  type AssetManifest,
  type BookId,
  type CellKind,
  type CutsceneScript,
  type ExtractedEnemyRecord,
  type Facing,
  type GridPose,
  type LightingProfile,
  type OreType,
  type PortalTarget,
  type RailShape,
  type UnifiedCell,
  type UnifiedWorldMap,
  type WorldBlockInfo,
  type WorldProgressState,
} from './types';

export interface LoadedWorldMap extends UnifiedWorldMap {
  readonly label: string;
  readonly spawn: GridPose;
  getNpcAt?(x: number, y: number): number | null;
  getObjectPropAt?(x: number, y: number): { picIndex: number; objId: number } | null;
  setDoorOpen(x: number, y: number, open: boolean): boolean;
  openChest(x: number, y: number): number | null;
  repairRail(x: number, y: number): boolean;
  depleteVein(x: number, y: number): OreType | null;
  applyWorldProgress(progress: WorldProgressState): void;
}

export function resolveRelativeAssetUrl(assetPath: string): string {
  const cleaned = assetPath.replace(/^\.\//, '').replace(/^\/+/, '');
  if (cleaned.startsWith('assets/')) {
    return `./${cleaned}`;
  }
  return `./assets/${cleaned}`;
}

export async function fetchAssetManifest(): Promise<AssetManifest> {
  const response = await fetch('./assets/manifest.json');
  if (!response.ok) {
    throw new Error(`Failed to load asset manifest (HTTP ${response.status})`);
  }
  const data: unknown = await response.json();
  if (typeof data !== 'object' || data === null || !('books' in data) || !('audio' in data)) {
    throw new Error('Invalid asset manifest structure');
  }
  return data as AssetManifest;
}

function isCellKind(value: unknown): value is CellKind {
  return typeof value === 'string' && (CELL_KINDS as readonly string[]).includes(value);
}

function isOreType(value: unknown): value is OreType {
  return typeof value === 'string' && (ORE_TYPES as readonly string[]).includes(value);
}

function isRailShape(value: unknown): value is RailShape {
  return typeof value === 'string' && (RAIL_SHAPES as readonly string[]).includes(value);
}

function toFacing(value: unknown, fallback: Facing = 0): Facing {
  if (value === 0 || value === 1 || value === 2 || value === 3) {
    return value;
  }
  return fallback;
}

function cellCoordKey(x: number, y: number): string {
  return `${x},${y}`;
}

function findSafeSpawn(
  width: number,
  height: number,
  getCell: (x: number, y: number) => UnifiedCell,
  preferred?: GridPose,
): GridPose {
  if (preferred) {
    const px = Math.max(0, Math.min(width - 1, Math.floor(preferred.x)));
    const py = Math.max(0, Math.min(height - 1, Math.floor(preferred.y)));
    const c = getCell(px, py);
    if (c.passable && !c.water && !c.portal) {
      return { x: px, y: py, facing: preferred.facing };
    }
  }

  // Search for a passable cell that also has a passable neighbor ahead
  for (let y = 2; y < height - 2; y += 1) {
    for (let x = 2; x < width - 2; x += 1) {
      const cell = getCell(x, y);
      if (!cell.passable || cell.water || cell.portal) continue;
      for (const f of [0, 1, 2, 3] as const) {
        const vec = FACING_VECTORS[f];
        const next = getCell(x + vec.dx, y + vec.dy);
        if (next.passable && !next.water && !next.portal) {
          return { x, y, facing: f };
        }
      }
    }
  }

  return { x: Math.min(16, width - 1), y: Math.min(16, height - 1), facing: 0 };
}

interface Book1MapJson {
  readonly book: 'book1';
  readonly mapId: string;
  readonly label?: string;
  readonly width: number;
  readonly height: number;
  readonly defaultLighting?: LightingProfile;
  readonly binaryPath: string;
  readonly binaryLayout: {
    readonly rawU32Offset: number;
    readonly kindIndexOffset: number;
    readonly metaBitsOffset: number;
  };
  readonly kindTable: readonly string[];
  readonly spawn?: { readonly x: number; readonly y: number; readonly facing: number };
  readonly doors?: ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly facing?: number;
    readonly locked?: boolean;
    readonly texId?: number;
  }>;
  readonly rails?: ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly shape?: string;
    readonly broken?: boolean;
  }>;
  readonly veins?: ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly oreType?: string;
  }>;
  readonly portals?: ReadonlyArray<{
    readonly srcX?: number;
    readonly srcY?: number;
    readonly x?: number;
    readonly y?: number;
    readonly targetMapId: string;
    readonly targetX: number;
    readonly targetY: number;
    readonly targetFacing?: number;
  }>;
}

interface Book1ChestRecord {
  readonly id: number;
  readonly empty?: boolean;
  readonly mapId?: string;
  readonly x: number;
  readonly y: number;
}

async function loadBook1Map(
  manifest: AssetManifest,
  mapId: string,
): Promise<LoadedWorldMap> {
  const bookManifest = manifest.books.book1;
  const mapEntry =
    bookManifest.maps.find((m) => m.id === mapId || m.layer === mapId) ?? bookManifest.maps[0];
  if (!mapEntry) {
    throw new Error(`No map found for Book I (${mapId})`);
  }

  const mapRes = await fetch(resolveRelativeAssetUrl(mapEntry.path));
  if (!mapRes.ok) {
    throw new Error(`Failed to fetch map JSON ${mapEntry.path}: HTTP ${mapRes.status}`);
  }
  const mapJson = (await mapRes.json()) as Book1MapJson;

  const binRes = await fetch(resolveRelativeAssetUrl(mapJson.binaryPath));
  if (!binRes.ok) {
    throw new Error(`Failed to fetch map binary ${mapJson.binaryPath}: HTTP ${binRes.status}`);
  }
  const binBuf = await binRes.arrayBuffer();
  const binView = new DataView(binBuf);
  const binBytes = new Uint8Array(binBuf);

  const width = mapJson.width || mapEntry.width;
  const height = mapJson.height || mapEntry.height;
  const defaultLighting: LightingProfile = mapJson.defaultLighting ?? mapEntry.lighting ?? 'outdoor';
  const hasCeiling = defaultLighting === 'mine' || defaultLighting === 'dungeon';

  const rawU32Offset = mapJson.binaryLayout.rawU32Offset;
  const kindIndexOffset = mapJson.binaryLayout.kindIndexOffset;
  const metaBitsOffset = mapJson.binaryLayout.metaBitsOffset;
  const kindTable = mapJson.kindTable;

  // Build overlay lookup maps
  const doorMap = new Map<string, { facing: Facing; locked: boolean; texId: number; open: boolean }>();
  for (const d of mapJson.doors ?? []) {
    doorMap.set(cellCoordKey(d.x, d.y), {
      facing: toFacing(d.facing, 0),
      locked: Boolean(d.locked),
      texId: typeof d.texId === 'number' ? d.texId : 0,
      open: false,
    });
  }

  const railMap = new Map<string, { shape: RailShape; broken: boolean }>();
  for (const r of mapJson.rails ?? []) {
    railMap.set(cellCoordKey(r.x, r.y), {
      shape: isRailShape(r.shape) ? r.shape : 'straight_ns',
      broken: Boolean(r.broken),
    });
  }

  const veinMap = new Map<string, { oreType: OreType; depleted: boolean }>();
  for (const v of mapJson.veins ?? []) {
    veinMap.set(cellCoordKey(v.x, v.y), {
      oreType: isOreType(v.oreType) ? v.oreType : 'iron',
      depleted: false,
    });
  }

  const portalMap = new Map<string, PortalTarget>();
  for (const p of mapJson.portals ?? []) {
    const px = typeof p.srcX === 'number' ? p.srcX : typeof p.x === 'number' ? p.x : -1;
    const py = typeof p.srcY === 'number' ? p.srcY : typeof p.y === 'number' ? p.y : -1;
    if (px >= 0 && py >= 0) {
      portalMap.set(cellCoordKey(px, py), {
        targetMapId: p.targetMapId,
        targetX: p.targetX,
        targetY: p.targetY,
        targetFacing: toFacing(p.targetFacing, 0),
      });
    }
  }

  const chestMap = new Map<string, { id: number; opened: boolean }>();
  const chestsPath = bookManifest.dataPaths['chests'];
  if (chestsPath) {
    try {
      const chestRes = await fetch(resolveRelativeAssetUrl(chestsPath));
      if (chestRes.ok) {
        const chestPayload = (await chestRes.json()) as { chests?: Book1ChestRecord[] } | Book1ChestRecord[];
        const list = Array.isArray(chestPayload) ? chestPayload : chestPayload.chests ?? [];
        for (const ch of list) {
          if (ch.empty) continue;
          if (ch.mapId && ch.mapId !== mapEntry.id) continue;
          chestMap.set(cellCoordKey(ch.x, ch.y), { id: ch.id, opened: false });
        }
      }
    } catch {
      // Optional overlay
    }
  }

  const cellCache = new Map<number, UnifiedCell>();

  const buildCell = (x: number, y: number): UnifiedCell => {
    const idx = y * width + x;
    const kindIdx = binBytes[kindIndexOffset + idx] ?? 0;
    const rawKind = kindTable[kindIdx];
    let kind: CellKind = isCellKind(rawKind) ? rawKind : 'void';
    const metaBits = binBytes[metaBitsOffset + idx] ?? 0;
    const rawFlags =
      rawU32Offset + idx * 4 + 4 <= binBuf.byteLength
        ? binView.getUint32(rawU32Offset + idx * 4, true)
        : 0;
    const tileId = (rawFlags >>> 16) & 0x7ff;

    let passable = (metaBits & 1) !== 0;
    const water = (metaBits & 2) !== 0 || kind === 'water';

    const key = cellCoordKey(x, y);
    const door = doorMap.get(key);
    const rail = railMap.get(key);
    const vein = veinMap.get(key);
    const portal = portalMap.get(key);
    const chest = chestMap.get(key);

    const activeDoor = door && (!passable || door.open) ? door : undefined;

    if (activeDoor) {
      kind = 'door';
      passable = activeDoor.open;
    } else if (kind === 'door' && passable) {
      kind = hasCeiling ? 'mine_floor' : 'town_floor';
    } else if (rail) {
      kind = rail.broken ? 'rail_broken' : 'rail_track';
      passable = !rail.broken;
    } else if (vein) {
      kind = vein.oreType === 'nuore' ? 'nuore_vein' : 'ore_vein';
      passable = false;
    } else if (chest) {
      kind = 'chest';
      passable = false;
    } else if (portal) {
      kind = 'portal';
      passable = true;
    }

    return {
      kind,
      passable,
      water,
      ceiling: hasCeiling,
      wallTexId: tileId,
      floorTexId: tileId,
      ceilingTexId: tileId,
      ...(activeDoor ? { door: { ...activeDoor } } : {}),
      ...(rail ? { rail: { ...rail } } : {}),
      ...(vein ? { vein: { ...vein } } : {}),
      ...(chest ? { chest: { ...chest } } : {}),
      ...(portal ? { portal } : {}),
      ...(water ? { shimmer: 'water' as const } : portal ? { shimmer: 'portal' as const } : {}),
      rawFlags,
    };
  };

  const getCell = (x: number, y: number): UnifiedCell => {
    const ix = Math.max(0, Math.min(width - 1, Math.floor(x)));
    const iy = Math.max(0, Math.min(height - 1, Math.floor(y)));
    const idx = iy * width + ix;
    const cached = cellCache.get(idx);
    if (cached) return cached;
    const built = buildCell(ix, iy);
    cellCache.set(idx, built);
    return built;
  };

  const spawn = findSafeSpawn(
    width,
    height,
    getCell,
    mapJson.spawn
      ? {
          x: mapJson.spawn.x,
          y: mapJson.spawn.y,
          facing: toFacing(mapJson.spawn.facing, 0),
        }
      : undefined,
  );

  return {
    book: 'book1',
    mapId: mapEntry.id,
    label: mapJson.label ?? mapEntry.label,
    width,
    height,
    defaultLighting,
    spawn,
    getCell,
    setDoorOpen(x: number, y: number, open: boolean): boolean {
      const key = cellCoordKey(x, y);
      const d = doorMap.get(key);
      if (!d) return false;
      d.open = open;
      d.locked = false;
      cellCache.delete(y * width + x);
      return true;
    },
    openChest(x: number, y: number): number | null {
      const key = cellCoordKey(x, y);
      const ch = chestMap.get(key);
      if (!ch || ch.opened) return null;
      ch.opened = true;
      cellCache.delete(y * width + x);
      return ch.id;
    },
    repairRail(x: number, y: number): boolean {
      const key = cellCoordKey(x, y);
      const r = railMap.get(key);
      if (!r || !r.broken) return false;
      r.broken = false;
      cellCache.delete(y * width + x);
      return true;
    },
    depleteVein(x: number, y: number): OreType | null {
      const key = cellCoordKey(x, y);
      const v = veinMap.get(key);
      if (!v || v.depleted) return null;
      v.depleted = true;
      cellCache.delete(y * width + x);
      return v.oreType;
    },
    applyWorldProgress(progress: WorldProgressState): void {
      const openedSet = new Set(progress.openedChestIds);
      for (const ch of chestMap.values()) {
        if (openedSet.has(ch.id)) {
          ch.opened = true;
        }
      }
      for (const key of progress.unlockedDoorKeys) {
        const prefix = `${mapEntry.id}:`;
        const coord = key.startsWith(prefix) ? key.slice(prefix.length) : key;
        const d = doorMap.get(coord);
        if (d) {
          d.open = true;
          d.locked = false;
        }
      }
      for (const key of progress.repairedRailKeys) {
        const prefix = `${mapEntry.id}:`;
        const coord = key.startsWith(prefix) ? key.slice(prefix.length) : key;
        const r = railMap.get(coord);
        if (r) {
          r.broken = false;
        }
      }
      for (const key of progress.depletedVeinKeys) {
        const prefix = `${mapEntry.id}:`;
        const coord = key.startsWith(prefix) ? key.slice(prefix.length) : key;
        const v = veinMap.get(coord);
        if (v) {
          v.depleted = true;
        }
      }
      cellCache.clear();
    },
  };
}

interface Book23MapJson {
  readonly book: 'book2' | 'book3';
  readonly mapId: string;
  readonly width: number;
  readonly height: number;
  readonly blockWidth: number;
  readonly blockHeight: number;
  readonly blockCols: number;
  readonly gridBinPath: string;
  readonly blocks?: ReadonlyArray<{
    readonly index: number;
    readonly col: number;
    readonly row: number;
    readonly code: string;
    readonly areaName: string;
    readonly lighting: LightingProfile;
    readonly musicIndex: number;
  }>;
  readonly specialCells?: ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly flags: number;
    readonly param: number;
  }>;
}

interface Book23WorldTablesJson {
  readonly cellKinds: Record<
    string,
    {
      readonly wall?: number;
      readonly floor?: number;
      readonly ceiling?: number;
    }
  >;
  readonly objectKinds?: Record<
    string,
    {
      readonly id?: number;
      readonly picN?: number;
      readonly picE?: number;
      readonly picS?: number;
      readonly picW?: number;
    }
  >;
  readonly teleports?: ReadonlyArray<{
    readonly id: number;
    readonly destX: number;
    readonly destY: number;
    readonly facingBits?: number;
  }>;
}

async function loadBook23Map(
  manifest: AssetManifest,
  book: 'book2' | 'book3',
): Promise<LoadedWorldMap> {
  const bookManifest = manifest.books[book];
  const mapEntry = bookManifest.maps[0];
  if (!mapEntry) {
    throw new Error(`No map found for ${book}`);
  }

  const mapRes = await fetch(resolveRelativeAssetUrl(mapEntry.path));
  if (!mapRes.ok) {
    throw new Error(`Failed to fetch map JSON ${mapEntry.path}: HTTP ${mapRes.status}`);
  }
  const mapJson = (await mapRes.json()) as Book23MapJson;

  const binRes = await fetch(resolveRelativeAssetUrl(mapJson.gridBinPath));
  if (!binRes.ok) {
    throw new Error(`Failed to fetch grid binary ${mapJson.gridBinPath}: HTTP ${binRes.status}`);
  }
  const binBuf = await binRes.arrayBuffer();
  const binView = new DataView(binBuf);

  let cellKinds: Book23WorldTablesJson['cellKinds'] = {};
  let objectKinds: NonNullable<Book23WorldTablesJson['objectKinds']> = {};
  let teleports: NonNullable<Book23WorldTablesJson['teleports']> = [];
  const wtPath = bookManifest.dataPaths['worldTables'];
  if (wtPath) {
    const wtRes = await fetch(resolveRelativeAssetUrl(wtPath));
    if (wtRes.ok) {
      const wtJson = (await wtRes.json()) as Book23WorldTablesJson;
      cellKinds = wtJson.cellKinds ?? {};
      objectKinds = wtJson.objectKinds ?? {};
      teleports = wtJson.teleports ?? [];
    }
  }

  const width = mapJson.width || mapEntry.width;
  const height = mapJson.height || mapEntry.height;
  const blockW = mapJson.blockWidth || 40;
  const blockH = mapJson.blockHeight || 24;
  const blockCols = mapJson.blockCols || Math.ceil(width / blockW);
  const blocks = mapJson.blocks ?? [];

  const bookTracks = manifest.audio.cmf.filter((t) => t.book === book);

  const portalMap = new Map<string, PortalTarget>();
  const npcMap = new Map<string, number>();
  for (const sc of mapJson.specialCells ?? []) {
    if (sc.x < 0 || sc.y < 0 || sc.x >= width || sc.y >= height) continue;
    if ((sc.flags & 0x8000) !== 0) {
      const tp = teleports[sc.param] ?? teleports[0];
      if (tp && tp.destX >= 0 && tp.destX < width && tp.destY >= 0 && tp.destY < height) {
        portalMap.set(cellCoordKey(sc.x, sc.y), {
          targetMapId: mapEntry.id,
          targetX: tp.destX,
          targetY: tp.destY,
          targetFacing: 0,
        });
      }
    }
    if ((sc.flags & 0x1000) !== 0 && sc.param > 0) {
      npcMap.set(cellCoordKey(sc.x, sc.y), sc.param);
    }
  }

  const getBlockInfo = (x: number, y: number): WorldBlockInfo | null => {
    const col = Math.floor(x / blockW);
    const row = Math.floor(y / blockH);
    const idx = row * blockCols + col;
    const block = blocks[idx];
    if (!block) return null;
    const track = bookTracks[block.musicIndex % Math.max(1, bookTracks.length)];
    return {
      code: block.code || `B${idx}`,
      name: block.areaName || mapEntry.label,
      lighting: block.lighting ?? 'outdoor',
      ...(track ? { musicTrackId: track.id } : {}),
    };
  };

  const BOOK23_DOOR_WALL_IDS = new Set([8, 44, 46, 59, 61, 66]);
  const doorStateMap = new Map<string, { open: boolean; locked: boolean; texId: number }>();
  const chestStateMap = new Map<string, { id: number; opened: boolean }>();

  for (const sc of mapJson.specialCells ?? []) {
    if (sc.x < 0 || sc.y < 0 || sc.x >= width || sc.y >= height) continue;
    if ((sc.flags & 0x0800) !== 0) {
      chestStateMap.set(cellCoordKey(sc.x, sc.y), { id: 10000 + sc.param, opened: false });
    }
  }

  const cellCache = new Map<number, UnifiedCell>();

  const getCell = (x: number, y: number): UnifiedCell => {
    const ix = Math.max(0, Math.min(width - 1, Math.floor(x)));
    const iy = Math.max(0, Math.min(height - 1, Math.floor(y)));
    const idx = iy * width + ix;
    const cached = cellCache.get(idx);
    if (cached) return cached;

    const byteOff = idx * 4;
    const cellKindId = byteOff + 2 <= binBuf.byteLength ? binView.getUint16(byteOff, true) : 0;
    const rawFlags = byteOff + 4 <= binBuf.byteLength ? binView.getUint32(byteOff, true) : 0;
    const ck = cellKinds[String(cellKindId)];
    const isWall = ck !== undefined ? (ck.wall ?? 0) > 0 : cellKindId >= 2;
    const rawWall = ck?.wall ?? cellKindId;
    const rawFloor = ck?.floor ?? cellKindId;
    const rawCeil = ck?.ceiling ?? 0;
    const wallTexId = rawWall;
    const floorTexId = rawFloor;
    const ceilingTexId = rawCeil;
    const hasCeiling = rawCeil > 0;
    const key = cellCoordKey(ix, iy);
    const portal = portalMap.get(key);
    const chest = chestStateMap.get(key);

    const isDoorWall = isWall && BOOK23_DOOR_WALL_IDS.has(wallTexId);
    let doorState = doorStateMap.get(key);
    if (isDoorWall && !doorState) {
      doorState = { open: false, locked: false, texId: wallTexId };
      doorStateMap.set(key, doorState);
    }

    const built: UnifiedCell = {
      kind: portal
        ? 'portal'
        : doorState
          ? 'door'
          : chest && !isWall
            ? 'chest'
            : isWall
              ? 'wall'
              : 'grass',
      passable: portal ? true : doorState ? doorState.open : !isWall,
      water: false,
      ceiling: hasCeiling,
      wallTexId,
      floorTexId,
      ceilingTexId,
      ...(doorState
        ? {
            door: {
              open: doorState.open,
              locked: doorState.locked,
              facing: 0 as Facing,
              texId: doorState.texId,
            },
          }
        : {}),
      ...(chest && !isWall ? { chest: { ...chest } } : {}),
      ...(portal ? { portal, shimmer: 'portal' as const } : {}),
      rawFlags,
    };
    cellCache.set(idx, built);
    return built;
  };

  const invalidateCell = (x: number, y: number): void => {
    cellCache.delete(y * width + x);
  };

  const preferredSpawn: GridPose =
    book === 'book3'
      ? { x: 476, y: 35, facing: 3 }
      : { x: 173, y: 36, facing: 3 };
  const spawn = findSafeSpawn(width, height, getCell, preferredSpawn);

  return {
    book,
    mapId: mapEntry.id,
    label: mapEntry.label,
    width,
    height,
    defaultLighting: mapEntry.lighting ?? 'outdoor',
    spawn,
    getCell,
    getBlockInfo,
    getNpcAt: (x, y) => npcMap.get(cellCoordKey(x, y)) ?? null,
    getObjectPropAt: (x, y) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return null;
      const byteOff = (y * width + x) * 4 + 2;
      if (byteOff + 2 > binBuf.byteLength) return null;
      const objRaw = binView.getUint16(byteOff, true);
      const objId = objRaw & 0x0fff;
      if (objId === 0) return null;
      const ok = objectKinds[String(objId)];
      const picIndex = ok?.picS ?? ok?.picN ?? 0;
      if (picIndex < 8) return null;
      return { picIndex, objId };
    },
    setDoorOpen: (x, y, open) => {
      const key = cellCoordKey(x, y);
      // Ensure cell is inspected first so doorStateMap is populated
      getCell(x, y);
      const d = doorStateMap.get(key);
      if (!d) return false;
      d.open = open;
      d.locked = false;
      invalidateCell(x, y);
      return true;
    },
    openChest: (x, y) => {
      const ch = chestStateMap.get(cellCoordKey(x, y));
      if (!ch || ch.opened) return null;
      ch.opened = true;
      invalidateCell(x, y);
      return ch.id;
    },
    repairRail: () => false,
    depleteVein: () => null,
    applyWorldProgress: (progress) => {
      for (const doorKey of progress.unlockedDoorKeys) {
        const prefix = `${mapEntry.id}:`;
        if (doorKey.startsWith(prefix)) {
          const [xs, ys] = doorKey.slice(prefix.length).split(',');
          const x = Number.parseInt(xs ?? '', 10);
          const y = Number.parseInt(ys ?? '', 10);
          if (Number.isFinite(x) && Number.isFinite(y)) {
            getCell(x, y);
            const d = doorStateMap.get(cellCoordKey(x, y));
            if (d) {
              d.open = true;
              d.locked = false;
              invalidateCell(x, y);
            }
          }
        }
      }
      for (const [k, ch] of chestStateMap) {
        if (progress.openedChestIds.includes(ch.id)) {
          ch.opened = true;
          const [xs, ys] = k.split(',');
          const x = Number.parseInt(xs ?? '', 10);
          const y = Number.parseInt(ys ?? '', 10);
          if (Number.isFinite(x) && Number.isFinite(y)) invalidateCell(x, y);
        }
      }
    },
  };
}

export async function loadWorldMap(
  manifest: AssetManifest,
  book: BookId,
  mapId?: string,
): Promise<LoadedWorldMap> {
  if (book === 'book1') {
    return loadBook1Map(manifest, mapId ?? 'book1:world');
  }
  return loadBook23Map(manifest, book);
}

export async function loadBookEnemies(
  manifest: AssetManifest,
  book: BookId,
): Promise<ExtractedEnemyRecord[]> {
  // For Book I, fall back to Book II's rich 61-monster VGA bestiary for the 10-frame previewer
  const sourceBook: 'book2' | 'book3' = book === 'book3' ? 'book3' : 'book2';
  const enemiesPath = manifest.books[sourceBook].dataPaths['enemies'];
  if (!enemiesPath) return [];
  const res = await fetch(resolveRelativeAssetUrl(enemiesPath));
  if (!res.ok) return [];
  const payload = (await res.json()) as { enemies?: ExtractedEnemyRecord[] };
  return Array.isArray(payload.enemies) ? payload.enemies : [];
}

export function buildIntroCutsceneScript(manifest: AssetManifest, book: BookId): CutsceneScript {
  const cmfTracks = manifest.audio.cmf;
  const cutsceneTrack =
    cmfTracks.find((t) => t.book === (book === 'book3' ? 'book3' : 'book2') && t.mood === 'cutscene') ??
    cmfTracks.find((t) => t.mood === 'cutscene') ??
    cmfTracks[0];

  const sfxBook: 'book2' | 'book3' = book === 'book3' ? 'book3' : 'book2';
  const bookSfx = manifest.audio.sfx.filter((s) => s.book === sfxBook);
  const voice0 = bookSfx[0]?.id ?? manifest.audio.sfx[0]?.id;
  const voice1 = bookSfx[1]?.id ?? voice0;
  const voice2 = bookSfx[2]?.id ?? voice0;

  if (book === 'book1') {
    return {
      id: 'intro-book1',
      book: 'book1',
      title: 'Yendorian Tales: Book I — Prologue',
      ...(cutsceneTrack ? { musicId: cutsceneTrack.id } : {}),
      slides: [
        {
          imagePath: resolveRelativeAssetUrl('book2/screens/screen_00.png'),
          durationMs: 5500,
          fadeInMs: 450,
          fadeOutMs: 450,
          ...(voice0 ? { sfxId: voice0 } : {}),
          subtitles: [
            {
              startMs: 0,
              endMs: 5500,
              speaker: 'Chronicler',
              text: 'Darkness gathers over the realm of Yendor as the Orb of Zamora falls into shadow.',
            },
          ],
        },
        {
          imagePath: resolveRelativeAssetUrl('book2/screens/screen_01.png'),
          durationMs: 5500,
          fadeInMs: 450,
          fadeOutMs: 450,
          ...(voice1 ? { sfxId: voice1 } : {}),
          subtitles: [
            {
              startMs: 0,
              endMs: 5500,
              speaker: 'Elder of Saccate',
              text: 'Four brave adventurers answer the call to delve the deep mines and reclaim the light.',
            },
          ],
        },
        {
          imagePath: resolveRelativeAssetUrl('book2/screens/screen_02.png'),
          durationMs: 5500,
          fadeInMs: 450,
          fadeOutMs: 450,
          ...(voice2 ? { sfxId: voice2 } : {}),
          subtitles: [
            {
              startMs: 0,
              endMs: 5500,
              speaker: 'Chronicler',
              text: 'Prepare your torches, steel, and spells—the quest for Yendor begins anew.',
            },
          ],
        },
      ],
    };
  }

  if (book === 'book2') {
    return {
      id: 'intro-book2',
      book: 'book2',
      title: 'Yendorian Tales: Book I — Chapter 2',
      ...(cutsceneTrack ? { musicId: cutsceneTrack.id } : {}),
      slides: [
        {
          imagePath: resolveRelativeAssetUrl('book2/screens/screen_00.png'),
          durationMs: 5500,
          fadeInMs: 450,
          fadeOutMs: 450,
          ...(voice0 ? { sfxId: voice0 } : {}),
          subtitles: [
            {
              startMs: 0,
              endMs: 5500,
              speaker: 'Narrator',
              text: 'Beyond the harbors of Port Hope lie the Lost Isles of Yendor, shrouded in ancient mystery.',
            },
          ],
        },
        {
          imagePath: resolveRelativeAssetUrl('book2/screens/screen_01.png'),
          durationMs: 5500,
          fadeInMs: 450,
          fadeOutMs: 450,
          ...(voice1 ? { sfxId: voice1 } : {}),
          subtitles: [
            {
              startMs: 0,
              endMs: 5500,
              speaker: 'Herald',
              text: 'Old foes stir within forgotten fortresses, guarding secrets forged in Nuore.',
            },
          ],
        },
        {
          imagePath: resolveRelativeAssetUrl('book2/screens/screen_03.png'),
          durationMs: 5500,
          fadeInMs: 450,
          fadeOutMs: 450,
          ...(voice2 ? { sfxId: voice2 } : {}),
          subtitles: [
            {
              startMs: 0,
              endMs: 5500,
              speaker: 'Narrator',
              text: 'Set sail with your companions and chart every corridor of Chapter 2.',
            },
          ],
        },
      ],
    };
  }

  return {
    id: 'intro-book3',
    book: 'book3',
    title: 'Yendorian Tales: The Tyrants of Thaine',
    ...(cutsceneTrack ? { musicId: cutsceneTrack.id } : {}),
    slides: [
      {
        imagePath: resolveRelativeAssetUrl('book3/screens/screen_00.png'),
        durationMs: 5500,
        fadeInMs: 450,
        fadeOutMs: 450,
        ...(voice0 ? { sfxId: voice0 } : {}),
        subtitles: [
          {
            startMs: 0,
            endMs: 5500,
            speaker: 'Chronicler of Thaine',
            text: 'Across the Dwarven Homeland, the iron grip of the Tyrants of Thaine tightens.',
          },
        ],
      },
      {
        imagePath: resolveRelativeAssetUrl('book3/screens/screen_01.png'),
        durationMs: 5500,
        fadeInMs: 450,
        fadeOutMs: 450,
        ...(voice1 ? { sfxId: voice1 } : {}),
        subtitles: [
          {
            startMs: 0,
            endMs: 5500,
            speaker: 'Captain',
            text: 'Only a seasoned band of heroes can break the siege and restore freedom to Thaine.',
          },
        ],
      },
      {
        imagePath: resolveRelativeAssetUrl('book3/screens/screen_02.png'),
        durationMs: 5500,
        fadeInMs: 450,
        fadeOutMs: 450,
        ...(voice2 ? { sfxId: voice2 } : {}),
        subtitles: [
          {
            startMs: 0,
            endMs: 5500,
            speaker: 'Chronicler of Thaine',
            text: 'Step forth into the final chapter of the Yendorian saga.',
          },
        ],
      },
    ],
  };
}
