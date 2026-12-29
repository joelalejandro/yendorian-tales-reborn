import type { Facing, LightingProfile, WorldLayerId } from './types';

export interface Book1RegionDef {
  readonly id: string;
  readonly name: string;
  readonly layer: WorldLayerId;
  readonly mapId: 'book1:world' | 'book1:town' | 'book1:mine';
  readonly lighting: LightingProfile;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly entryX: number;
  readonly entryY: number;
  readonly entryFacing: Facing;
}

/**
 * Canonical Book I towns, mines, and sanctuaries mapped onto the three 256x256 layers.
 */
export const BOOK1_REGIONS: readonly Book1RegionDef[] = Object.freeze([
  {
    id: 'overworld',
    name: 'Overworld of Yendor',
    layer: 'world',
    mapId: 'book1:world',
    lighting: 'outdoor',
    minX: 0,
    minY: 0,
    maxX: 255,
    maxY: 255,
    entryX: 57,
    entryY: 51,
    entryFacing: 2,
  },
  {
    id: 'saccate',
    name: 'Saccate',
    layer: 'town',
    mapId: 'book1:town',
    lighting: 'town',
    minX: 0,
    minY: 0,
    maxX: 63,
    maxY: 63,
    entryX: 30,
    entryY: 16,
    entryFacing: 0,
  },
  {
    id: 'new_devon',
    name: 'New Devon',
    layer: 'town',
    mapId: 'book1:town',
    lighting: 'town',
    minX: 64,
    minY: 0,
    maxX: 127,
    maxY: 63,
    entryX: 90,
    entryY: 24,
    entryFacing: 0,
  },
  {
    id: 'port_hope',
    name: 'Port Hope',
    layer: 'town',
    mapId: 'book1:town',
    lighting: 'town',
    minX: 128,
    minY: 0,
    maxX: 191,
    maxY: 63,
    entryX: 152,
    entryY: 24,
    entryFacing: 0,
  },
  {
    id: 'helsingor',
    name: 'Helsingor',
    layer: 'town',
    mapId: 'book1:town',
    lighting: 'town',
    minX: 192,
    minY: 0,
    maxX: 255,
    maxY: 63,
    entryX: 220,
    entryY: 24,
    entryFacing: 0,
  },
  {
    id: 'duomin',
    name: 'Duomin',
    layer: 'town',
    mapId: 'book1:town',
    lighting: 'town',
    minX: 0,
    minY: 64,
    maxX: 127,
    maxY: 140,
    entryX: 48,
    entryY: 96,
    entryFacing: 0,
  },
  {
    id: 'moloch',
    name: 'Moloch',
    layer: 'town',
    mapId: 'book1:town',
    lighting: 'town',
    minX: 128,
    minY: 64,
    maxX: 255,
    maxY: 140,
    entryX: 180,
    entryY: 96,
    entryFacing: 0,
  },
  {
    id: 'athaneum',
    name: 'Athaneum',
    layer: 'town',
    mapId: 'book1:town',
    lighting: 'town',
    minX: 0,
    minY: 141,
    maxX: 127,
    maxY: 255,
    entryX: 60,
    entryY: 190,
    entryFacing: 0,
  },
  {
    id: 'thieves_town',
    name: "Thieves' Town",
    layer: 'town',
    mapId: 'book1:town',
    lighting: 'town',
    minX: 128,
    minY: 141,
    maxX: 255,
    maxY: 255,
    entryX: 196,
    entryY: 196,
    entryFacing: 0,
  },
  {
    id: 'northern_mines',
    name: 'Northern Mountain Mines',
    layer: 'mine',
    mapId: 'book1:mine',
    lighting: 'mine',
    minX: 0,
    minY: 0,
    maxX: 127,
    maxY: 127,
    entryX: 23,
    entryY: 24,
    entryFacing: 0,
  },
  {
    id: 'coastal_caverns',
    name: 'Coastal Caverns',
    layer: 'mine',
    mapId: 'book1:mine',
    lighting: 'mine',
    minX: 128,
    minY: 0,
    maxX: 255,
    maxY: 127,
    entryX: 160,
    entryY: 40,
    entryFacing: 0,
  },
  {
    id: 'eastern_mines',
    name: 'Eastern Mountain Mines',
    layer: 'mine',
    mapId: 'book1:mine',
    lighting: 'mine',
    minX: 0,
    minY: 128,
    maxX: 127,
    maxY: 255,
    entryX: 60,
    entryY: 180,
    entryFacing: 0,
  },
  {
    id: 'paltivar_sanctum',
    name: "Paltivar's Sanctum",
    layer: 'mine',
    mapId: 'book1:mine',
    lighting: 'dungeon',
    minX: 128,
    minY: 128,
    maxX: 255,
    maxY: 255,
    entryX: 200,
    entryY: 200,
    entryFacing: 0,
  },
]);

export function resolveBook1Region(mapId: string, x: number, y: number): Book1RegionDef {
  const match = BOOK1_REGIONS.find(
    (r) => r.mapId === mapId && x >= r.minX && x <= r.maxX && y >= r.minY && y <= r.maxY,
  );
  if (match) return match;
  return BOOK1_REGIONS.find((r) => r.mapId === mapId) ?? BOOK1_REGIONS[0]!;
}
