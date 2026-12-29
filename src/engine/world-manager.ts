import type { GridPose, UnifiedWorldMap } from './types';
import { resolveBook1Region } from './book1-world-map';

/**
 * Manages fog-of-war exploration state and area/region resolution across Book I, II, and III.
 */
export class WorldManager {
  private readonly exploredByMap = new Map<string, Set<string>>();

  markExploredRadius(mapId: string, cx: number, cy: number, radius = 3): void {
    let set = this.exploredByMap.get(mapId);
    if (!set) {
      set = new Set<string>();
      this.exploredByMap.set(mapId, set);
    }
    const r = Math.max(1, Math.floor(radius));
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (dx * dx + dy * dy <= r * r + 1) {
          set.add(`${cx + dx},${cy + dy}`);
        }
      }
    }
  }

  isCellExplored(mapId: string, x: number, y: number): boolean {
    return this.exploredByMap.get(mapId)?.has(`${x},${y}`) ?? false;
  }

  getExploredCount(mapId: string): number {
    return this.exploredByMap.get(mapId)?.size ?? 0;
  }

  getAreaDisplayName(map: UnifiedWorldMap, pose: GridPose): string {
    if (map.book === 'book1') {
      return resolveBook1Region(map.mapId, pose.x, pose.y).name;
    }
    return map.getBlockInfo?.(pose.x, pose.y)?.name ?? map.mapId;
  }

  exportExploredSummary(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [mapId, cells] of this.exploredByMap.entries()) {
      out[mapId] = `${cells.size}`;
    }
    return out;
  }
}
