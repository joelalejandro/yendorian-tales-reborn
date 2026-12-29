import type { SyncableBillboardEntity } from '../renderer';
import {
  FACING_VECTORS,
  type ExtractedEnemyRecord,
  type GridPose,
  type UnifiedWorldMap,
} from './types';

export const BOOK1_ENEMY_IMPASS_BIT = 1 << 27;

export interface WorldNpcEntity {
  readonly id: string;
  readonly npcId: string;
  readonly name: string;
  readonly townId: string;
  readonly mapId: string;
  readonly x: number;
  readonly y: number;
  readonly spriteId: string;
}

export interface WorldMonsterGroup {
  readonly id: string;
  readonly mapId: string;
  x: number;
  y: number;
  readonly enemyName: string;
  readonly enemyIndex: number;
  readonly count: number;
  readonly spriteId: string;
  readonly translucent: boolean;
  readonly idleMode: 'static' | 'pingPong' | 'loop';
  defeated: boolean;
}

export const BOOK1_CANONICAL_NPCS: readonly WorldNpcEntity[] = Object.freeze([
  { id: 'npc-dewey', npcId: 'dewey', name: 'Dewey', townId: 'saccate', mapId: 'book1:town', x: 28, y: 16, spriteId: 'cat2_monsters_narrow:0' },
  { id: 'npc-governor-saccate', npcId: 'governor_saccate', name: 'Governor of Saccate', townId: 'saccate', mapId: 'book1:town', x: 32, y: 16, spriteId: 'cat2_monsters_narrow:10' },
  { id: 'npc-lynn', npcId: 'lynn', name: 'Lynn the Seer', townId: 'saccate', mapId: 'book1:town', x: 26, y: 20, spriteId: 'cat2_monsters_narrow:20' },
  { id: 'npc-mining-clerk', npcId: 'mining_store', name: 'Mining Company Clerk', townId: 'saccate', mapId: 'book1:town', x: 34, y: 20, spriteId: 'cat2_monsters_narrow:30' },
  { id: 'npc-tavern-keeper', npcId: 'tavern_keeper', name: 'Saccate Tavern Keeper', townId: 'saccate', mapId: 'book1:town', x: 24, y: 18, spriteId: 'cat2_monsters_narrow:40' },
  { id: 'npc-bailey', npcId: 'bailey', name: 'Bailey', townId: 'thieves_town', mapId: 'book1:town', x: 196, y: 194, spriteId: 'cat2_monsters_narrow:50' },
  { id: 'npc-new-devon-gov', npcId: 'governor_new_devon', name: 'Governor of New Devon', townId: 'new_devon', mapId: 'book1:town', x: 90, y: 22, spriteId: 'cat2_monsters_narrow:10' },
  { id: 'npc-port-hope-gov', npcId: 'governor_port_hope', name: 'Governor of Port Hope', townId: 'port_hope', mapId: 'book1:town', x: 152, y: 22, spriteId: 'cat2_monsters_narrow:10' },
  { id: 'npc-olga', npcId: 'olga', name: 'Olga', townId: 'helsingor', mapId: 'book1:town', x: 220, y: 22, spriteId: 'cat2_monsters_narrow:20' },
  { id: 'npc-duomin-elder', npcId: 'duomin_elder', name: 'Elder of Duomin', townId: 'duomin', mapId: 'book1:town', x: 48, y: 94, spriteId: 'cat2_monsters_narrow:30' },
  { id: 'npc-moloch-priest', npcId: 'moloch_priest', name: 'High Priest of Moloch', townId: 'moloch', mapId: 'book1:town', x: 180, y: 94, spriteId: 'cat2_monsters_narrow:40' },
  { id: 'npc-council-athaneum', npcId: 'council_athaneum', name: 'Council of Governors', townId: 'athaneum', mapId: 'book1:town', x: 60, y: 188, spriteId: 'cat2_monsters_narrow:10' },
  { id: 'npc-society-wizards', npcId: 'society_wizards', name: 'Archmage of the Society', townId: 'athaneum', mapId: 'book1:town', x: 64, y: 188, spriteId: 'cat2_monsters_narrow:50' },
]);

/**
 * Checks whether a monster group can legally step onto `(x, y)` — respecting passability,
 * water, and Book I's bit 27 `enemyImpass` boundary flag.
 */
export function canMonsterEnterCell(map: UnifiedWorldMap, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  const cell = map.getCell(x, y);
  if (!cell.passable || cell.water) return false;
  if (map.book === 'book1' && (cell.rawFlags & BOOK1_ENEMY_IMPASS_BIT) !== 0) {
    return false;
  }
  return true;
}

export class WorldSpawner {
  private readonly monstersByMap = new Map<string, WorldMonsterGroup[]>();

  getNpcsForMap(mapId: string): readonly WorldNpcEntity[] {
    if (mapId === 'book1:town') {
      return BOOK1_CANONICAL_NPCS;
    }
    return [];
  }

  findNpcAt(mapId: string, x: number, y: number): WorldNpcEntity | null {
    return this.getNpcsForMap(mapId).find((n) => n.x === x && n.y === y) ?? null;
  }

  spawnMonstersForMap(
    map: UnifiedWorldMap,
    enemies: readonly ExtractedEnemyRecord[],
    playerPose: GridPose,
    desiredCount = 6,
  ): WorldMonsterGroup[] {
    const existing = this.monstersByMap.get(map.mapId);
    if (existing && existing.length > 0) {
      return existing;
    }

    const groups: WorldMonsterGroup[] = [];
    if (map.mapId === 'book1:town') {
      this.monstersByMap.set(map.mapId, groups);
      return groups;
    }

    const offsets = [
      { dx: 4, dy: 0 },
      { dx: -4, dy: 2 },
      { dx: 2, dy: -5 },
      { dx: -3, dy: -4 },
      { dx: 6, dy: 4 },
      { dx: -6, dy: -2 },
    ];

    for (let i = 0; i < Math.min(desiredCount, offsets.length); i += 1) {
      const off = offsets[i]!;
      const mx = Math.max(1, Math.min(map.width - 2, playerPose.x + off.dx));
      const my = Math.max(1, Math.min(map.height - 2, playerPose.y + off.dy));
      if (!canMonsterEnterCell(map, mx, my)) continue;

      const enemy = enemies[i % Math.max(1, enemies.length)];
      const atlas = enemy && enemy.spriteCategory === 3 ? 'cat3_monsters_wide' : 'cat2_monsters_narrow';
      groups.push({
        id: `mob-${map.mapId}-${i}`,
        mapId: map.mapId,
        x: mx,
        y: my,
        enemyName: enemy?.name ?? 'Cave Goblin',
        enemyIndex: enemy?.index ?? i + 1,
        count: 1 + (i % 3),
        spriteId: `${atlas}:${enemy?.startFrameOffset ?? 0}`,
        translucent: Boolean(enemy?.translucent),
        idleMode: enemy?.idleMode ?? 'pingPong',
        defeated: false,
      });
    }

    this.monstersByMap.set(map.mapId, groups);
    return groups;
  }

  getActiveMonsters(mapId: string): WorldMonsterGroup[] {
    return (this.monstersByMap.get(mapId) ?? []).filter((m) => !m.defeated);
  }

  /**
   * Advances patrolling monsters by 1 step toward the player if within aggro radius (5 tiles),
   * or patrols deterministically while obeying `canMonsterEnterCell` (bit 27 `enemyImpass`).
   * Returns a monster group if it becomes adjacent (distance <= 1) to the player.
   */
  stepPatrols(
    map: UnifiedWorldMap,
    playerPose: GridPose,
    stepTick: number,
  ): WorldMonsterGroup | null {
    const groups = this.getActiveMonsters(map.mapId);
    let engaged: WorldMonsterGroup | null = null;

    for (let i = 0; i < groups.length; i += 1) {
      const mob = groups[i]!;
      const dist = Math.abs(mob.x - playerPose.x) + Math.abs(mob.y - playerPose.y);
      if (dist <= 1) {
        engaged = mob;
        continue;
      }

      let nx = mob.x;
      let ny = mob.y;
      if (dist <= 5) {
        // Aggro step toward player
        const stepX = Math.sign(playerPose.x - mob.x);
        const stepY = Math.sign(playerPose.y - mob.y);
        if (stepX !== 0 && canMonsterEnterCell(map, mob.x + stepX, mob.y)) {
          nx = mob.x + stepX;
        } else if (stepY !== 0 && canMonsterEnterCell(map, mob.x, mob.y + stepY)) {
          ny = mob.y + stepY;
        }
      } else {
        const dir = (((stepTick + i) % 4) as 0 | 1 | 2 | 3);
        const vec = FACING_VECTORS[dir];
        if (canMonsterEnterCell(map, mob.x + vec.dx, mob.y + vec.dy)) {
          nx = mob.x + vec.dx;
          ny = mob.y + vec.dy;
        }
      }

      mob.x = nx;
      mob.y = ny;
      if (Math.abs(mob.x - playerPose.x) + Math.abs(mob.y - playerPose.y) <= 1) {
        engaged = mob;
      }
    }

    return engaged;
  }

  markDefeated(mapId: string, groupId: string): void {
    const list = this.monstersByMap.get(mapId);
    if (!list) return;
    const target = list.find((m) => m.id === groupId);
    if (target) target.defeated = true;
  }

  toBillboardSpecs(mapId: string): SyncableBillboardEntity[] {
    const specs: SyncableBillboardEntity[] = [];
    for (const npc of this.getNpcsForMap(mapId)) {
      specs.push({
        id: npc.id,
        kind: 'npc',
        gridX: npc.x,
        gridY: npc.y,
        spriteId: npc.spriteId,
        frameCount: 1,
        idleMode: 'static',
        height: 1.55,
      });
    }
    for (const mob of this.getActiveMonsters(mapId)) {
      specs.push({
        id: mob.id,
        kind: 'monster',
        gridX: mob.x,
        gridY: mob.y,
        spriteId: mob.spriteId,
        frameCount: 10,
        idleMode: mob.idleMode,
        idleFps: 3,
        scale: 0.78,
        translucent: mob.translucent,
        height: 1.65,
      });
    }
    return specs;
  }
}
