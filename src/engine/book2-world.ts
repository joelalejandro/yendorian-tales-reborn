import type {
  DifficultyMode,
  Facing,
  GridPose,
  LightingProfile,
  PartyState,
  WorldProgressState,
} from './types';

export interface Book2BlockRecord {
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

export interface Book2SpecialCell {
  readonly x: number;
  readonly y: number;
  readonly flags: number;
  readonly param: number;
  readonly inBounds: boolean;
}

export interface Book2WorldJson {
  readonly book: 'book2';
  readonly mapId: string;
  readonly width: number;
  readonly height: number;
  readonly blockCols: number;
  readonly blockRows: number;
  readonly blockWidth: number;
  readonly blockHeight: number;
  readonly blockCount: number;
  readonly blocks: readonly Book2BlockRecord[];
  readonly specialCellCount: number;
  readonly specialCells: readonly Book2SpecialCell[];
  readonly blockMusic?: readonly number[];
  readonly areas?: readonly string[];
}

export interface Book2TeleportRecord {
  readonly id: number;
  readonly destX: number;
  readonly destY: number;
  readonly facingBits: number;
  readonly params: readonly number[];
}

export interface Book2PasswordRecord {
  readonly id: number;
  readonly word: string;
  readonly params: readonly number[];
}

export interface Book2WorldTablesJson {
  readonly book: 'book2';
  readonly teleportCount: number;
  readonly teleports: readonly Book2TeleportRecord[];
  readonly passwordCount: number;
  readonly passwords: readonly Book2PasswordRecord[];
}

export type Book2SpecialKind =
  | 'teleport'
  | 'password_door'
  | 'illusion_wall'
  | 'hazard'
  | 'container'
  | 'skill_check'
  | 'quartz_finale'
  | 'script_trigger';

export interface SpecialCellResolution {
  readonly triggered: boolean;
  readonly kind?: Book2SpecialKind;
  readonly teleportTarget?: GridPose;
  readonly requiresPassword?: { readonly passwordId: number; readonly prompt: string };
  readonly revealedIllusion?: boolean;
  readonly hazardDamage?: number;
  readonly finaleReached?: boolean;
  readonly party: PartyState;
  readonly world: WorldProgressState;
  readonly message: string;
}

function decodeFacingBits(facingBits: number): Facing {
  const high = (facingBits >>> 13) & 0x3;
  return high as Facing;
}

export function classifyBook2SpecialCell(cell: Book2SpecialCell): Book2SpecialKind {
  // Deterministic bit-flag classification aligned with Chapter 2 WORLD.DAT special cell flags
  if ((cell.flags & 0x8000) !== 0) return 'teleport';
  if ((cell.flags & 0x4000) !== 0) return 'password_door';
  if ((cell.flags & 0x2000) !== 0) return 'illusion_wall';
  if ((cell.flags & 0x1000) !== 0) return 'hazard';
  if ((cell.flags & 0x0800) !== 0) return 'container';
  if ((cell.flags & 0x0400) !== 0) return 'skill_check';
  if ((cell.flags & 0x0200) !== 0) return 'quartz_finale';
  return 'script_trigger';
}

export class Book2WorldController {
  readonly worldData: Book2WorldJson;
  readonly tables: Book2WorldTablesJson;
  private readonly cellIndex = new Map<string, Book2SpecialCell>();
  private readonly teleportById = new Map<number, Book2TeleportRecord>();
  private readonly passwordById = new Map<number, Book2PasswordRecord>();

  constructor(worldData: Book2WorldJson, tables: Book2WorldTablesJson) {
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

  getSpecialCellCount(): number {
    return this.cellIndex.size;
  }

  getActiveBlocks(): readonly Book2BlockRecord[] {
    return this.worldData.blocks.filter((b) => b.areaName.trim().length > 0);
  }

  getBlockAt(x: number, y: number): Book2BlockRecord | null {
    const col = Math.floor(x / Math.max(1, this.worldData.blockWidth));
    const row = Math.floor(y / Math.max(1, this.worldData.blockHeight));
    const idx = row * this.worldData.blockCols + col;
    return this.worldData.blocks[idx] ?? null;
  }

  getSpecialCell(x: number, y: number): Book2SpecialCell | null {
    return this.cellIndex.get(`${x},${y}`) ?? null;
  }

  resolveTeleport(teleportId: number): GridPose | null {
    const tp = this.teleportById.get(teleportId) ?? this.tables.teleports[teleportId % Math.max(1, this.tables.teleports.length)];
    if (!tp) return null;
    return {
      x: Math.max(0, Math.min(this.worldData.width - 1, tp.destX)),
      y: Math.max(0, Math.min(this.worldData.height - 1, tp.destY)),
      facing: decodeFacingBits(tp.facingBits),
    };
  }

  evaluateSpecialCell(
    x: number,
    y: number,
    party: PartyState,
    world: WorldProgressState,
    difficulty: DifficultyMode = 'modern',
  ): SpecialCellResolution {
    const sc = this.getSpecialCell(x, y);
    if (!sc) {
      return { triggered: false, party, world, message: '' };
    }

    const kind = classifyBook2SpecialCell(sc);
    const coordKey = `book2:world:${x},${y}`;

    switch (kind) {
      case 'teleport': {
        const dest = this.resolveTeleport(sc.param);
        if (!dest) {
          return { triggered: false, kind, party, world, message: 'Dormant teleportation rune.' };
        }
        const destBlock = this.getBlockAt(dest.x, dest.y);
        return {
          triggered: true,
          kind,
          teleportTarget: dest,
          party,
          world,
          message: `Teleported to ${destBlock?.areaName || 'distant passage'} (${dest.x}, ${dest.y}).`,
        };
      }

      case 'password_door': {
        if (world.unlockedDoorKeys.includes(coordKey)) {
          return {
            triggered: true,
            kind,
            party,
            world,
            message: 'The sealed password gate stands open.',
          };
        }
        const pwIdx = sc.param % Math.max(1, this.tables.passwords.length);
        return {
          triggered: true,
          kind,
          requiresPassword: {
            passwordId: pwIdx,
            prompt: 'A resonant stone door demands the spoken password.',
          },
          party,
          world,
          message: 'A password-sealed door blocks the way.',
        };
      }

      case 'illusion_wall': {
        const nextWorld: WorldProgressState = world.unlockedDoorKeys.includes(coordKey)
          ? world
          : { ...world, unlockedDoorKeys: [...world.unlockedDoorKeys, coordKey] };
        return {
          triggered: true,
          kind,
          revealedIllusion: true,
          party,
          world: nextWorld,
          message: 'The wall shimmers and parts — an illusionary passage revealed!',
        };
      }

      case 'hazard': {
        const baseDmg = difficulty === 'classic' ? 12 : 7;
        const bestDodge = party.heroes.reduce((b, h) => Math.max(b, h.skills.dodging), 0);
        const dmg = Math.max(2, baseDmg - Math.floor(bestDodge / 12));
        const nextParty: PartyState = {
          ...party,
          heroes: party.heroes.map((h) =>
            h.hp > 0 ? { ...h, hp: Math.max(1, h.hp - dmg) } : h,
          ),
        };
        return {
          triggered: true,
          kind,
          hazardDamage: dmg,
          party: nextParty,
          world,
          message: `Trap hazard triggered! Each hero suffers ${dmg} damage.`,
        };
      }

      case 'container': {
        const chestId = 10000 + sc.param;
        if (world.openedChestIds.includes(chestId)) {
          return { triggered: true, kind, party, world, message: 'This alcove container is already empty.' };
        }
        const goldGain = 35 + (sc.param % 60);
        const nextWorld: WorldProgressState = {
          ...world,
          openedChestIds: [...world.openedChestIds, chestId],
        };
        const nextParty: PartyState = {
          ...party,
          gold: party.gold + goldGain,
          ore: { ...party.ore, nuore: party.ore.nuore + 1 },
        };
        return {
          triggered: true,
          kind,
          party: nextParty,
          world: nextWorld,
          message: `Searched container and recovered ${goldGain}g and 1 raw Nuore!`,
        };
      }

      case 'skill_check': {
        const bestLock = party.heroes.reduce((b, h) => Math.max(b, h.skills.lockpickingTraps), 0);
        const passed = bestLock >= 15;
        return {
          triggered: true,
          kind,
          party,
          world: passed
            ? { ...world, questFlags: { ...world.questFlags, [`skill:${x},${y}`]: true } }
            : world,
          message: passed
            ? 'Party overcame the dungeon mechanism!'
            : 'Mechanism resisted — higher Lockpicking & Traps skill recommended.',
        };
      }

      case 'quartz_finale': {
        const nextWorld: WorldProgressState = {
          ...world,
          questFlags: { ...world.questFlags, book2_quartz_chamber: true },
        };
        return {
          triggered: true,
          kind,
          finaleReached: true,
          party,
          world: nextWorld,
          message: 'Entered the Quartz Chamber — the conspiracy of Cyril, Simech, and Irudon unravels!',
        };
      }

      default:
        return {
          triggered: true,
          kind,
          party,
          world: { ...world, questFlags: { ...world.questFlags, [`script:${x},${y}`]: true } },
          message: `Activated Chapter 2 script trigger #${sc.param}.`,
        };
    }
  }

  submitPasswordDoor(
    x: number,
    y: number,
    passwordId: number,
    spokenWord: string,
    world: WorldProgressState,
  ): { unlocked: boolean; world: WorldProgressState; message: string } {
    const rec = this.passwordById.get(passwordId) ?? this.tables.passwords[passwordId];
    if (!rec) {
      return { unlocked: false, world, message: 'No password lock registered here.' };
    }
    const clean = spokenWord.trim().toUpperCase();
    if (clean !== rec.word.trim().toUpperCase()) {
      return { unlocked: false, world, message: `The word "${spokenWord}" echoes without effect.` };
    }
    const coordKey = `book2:world:${x},${y}`;
    const nextWorld: WorldProgressState = world.unlockedDoorKeys.includes(coordKey)
      ? world
      : { ...world, unlockedDoorKeys: [...world.unlockedDoorKeys, coordKey] };
    return {
      unlocked: true,
      world: nextWorld,
      message: `Password "${rec.word}" accepted! The sealed door slides open.`,
    };
  }
}
