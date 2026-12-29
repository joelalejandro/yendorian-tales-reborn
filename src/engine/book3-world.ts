import type { Facing, GridPose, LightingProfile, WorldProgressState } from './types';
import type { SpellDefinition } from './spells';

export interface Book3BlockRecord {
  readonly index: number;
  readonly col: number;
  readonly row: number;
  readonly areaIndex: number;
  readonly areaName: string;
  readonly code: string;
  readonly envKind: number;
  readonly flags: number;
  readonly lighting: LightingProfile;
  readonly musicIndex: number;
}

export interface Book3SpecialCell {
  readonly x: number;
  readonly y: number;
  readonly flags: number;
  readonly param: number;
  readonly inBounds: boolean;
}

export interface Book3WorldJson {
  readonly book: 'book3';
  readonly mapId: string;
  readonly width: number;
  readonly height: number;
  readonly blockCols: number;
  readonly blockRows: number;
  readonly blockWidth: number;
  readonly blockHeight: number;
  readonly blockCount: number;
  readonly blocks: readonly Book3BlockRecord[];
  readonly specialCellCount: number;
  readonly specialCells: readonly Book3SpecialCell[];
}

export interface Book3TeleportRecord {
  readonly id: number;
  readonly destX: number;
  readonly destY: number;
  readonly facingBits: number;
  readonly params: readonly number[];
}

export interface Book3PasswordRecord {
  readonly id: number;
  readonly word: string;
  readonly params: readonly number[];
}

export interface Book3WorldTablesJson {
  readonly book: 'book3';
  readonly teleportCount: number;
  readonly teleports: readonly Book3TeleportRecord[];
  readonly passwordCount: number;
  readonly passwords: readonly Book3PasswordRecord[];
}

/** Expanded Tyrants of Thaine high-tier & survival spells. */
export const BOOK3_EXPANDED_SPELLS: Readonly<Record<number, SpellDefinition>> = Object.freeze({
  17: {
    id: 17,
    name: 'Acid Rain',
    school: 'arcane',
    target: 'all_enemies',
    mpCost: 14,
    nuoreCost: 3,
    basePower: 30,
    description: 'Calls down a corrosive storm that melts dragon scales and heavy armor.',
    lightColor: 0x7dff5e,
  },
  18: {
    id: 18,
    name: 'Cold Ward',
    school: 'divine',
    target: 'party',
    mpCost: 8,
    nuoreCost: 2,
    basePower: 0,
    description: 'Shields the party against freezing blizzard landscapes.',
    lightColor: 0x99e6ff,
  },
  19: {
    id: 19,
    name: 'Heat Ward',
    school: 'divine',
    target: 'party',
    mpCost: 8,
    nuoreCost: 2,
    basePower: 0,
    description: 'Shields the party against scorching volcanic heat zones.',
    lightColor: 0xffa64d,
  },
});

export class Book3WorldController {
  readonly worldData: Book3WorldJson;
  readonly tables: Book3WorldTablesJson;
  private readonly cellIndex = new Map<string, Book3SpecialCell>();
  private readonly teleportById = new Map<number, Book3TeleportRecord>();
  private readonly passwordById = new Map<number, Book3PasswordRecord>();

  constructor(worldData: Book3WorldJson, tables: Book3WorldTablesJson) {
    this.worldData = worldData;
    this.tables = tables;
    for (const sc of worldData.specialCells) {
      if (sc.inBounds) {
        this.cellIndex.set(`${sc.x},${sc.y}`, sc);
      }
    }
    for (const tp of tables.teleports) {
      this.teleportById.set(tp.id, tp);
    }
    for (const pw of tables.passwords) {
      this.passwordById.set(pw.id, pw);
    }
  }

  getActiveBlocks(): readonly Book3BlockRecord[] {
    return this.worldData.blocks.filter((b) => b.areaName.trim().length > 0);
  }

  getSpecialCellCount(): number {
    return this.cellIndex.size;
  }

  getBlockAt(x: number, y: number): Book3BlockRecord | null {
    const col = Math.floor(x / Math.max(1, this.worldData.blockWidth));
    const row = Math.floor(y / Math.max(1, this.worldData.blockHeight));
    const idx = row * this.worldData.blockCols + col;
    return this.worldData.blocks[idx] ?? null;
  }

  resolveTeleport(teleportId: number): GridPose | null {
    const tp =
      this.teleportById.get(teleportId) ??
      this.tables.teleports[teleportId % Math.max(1, this.tables.teleports.length)];
    if (!tp) return null;
    const facing = ((tp.facingBits >>> 13) & 0x3) as Facing;
    return {
      x: Math.max(0, Math.min(this.worldData.width - 1, tp.destX)),
      y: Math.max(0, Math.min(this.worldData.height - 1, tp.destY)),
      facing,
    };
  }

  submitPassword(
    x: number,
    y: number,
    passwordId: number,
    spokenWord: string,
    world: WorldProgressState,
  ): { unlocked: boolean; world: WorldProgressState; message: string } {
    const rec = this.passwordById.get(passwordId) ?? this.tables.passwords[passwordId];
    if (!rec) {
      return { unlocked: false, world, message: 'No password seal found.' };
    }
    if (spokenWord.trim().toUpperCase() !== rec.word.trim().toUpperCase()) {
      return { unlocked: false, world, message: `The word "${spokenWord}" fails to stir the seal.` };
    }
    const key = `book3:world:${x},${y}`;
    const nextWorld: WorldProgressState = world.unlockedDoorKeys.includes(key)
      ? world
      : { ...world, unlockedDoorKeys: [...world.unlockedDoorKeys, key] };
    return {
      unlocked: true,
      world: nextWorld,
      message: `Spoke "${rec.word}" — the Thaine seal unlocks!`,
    };
  }
}
