/**
 * Canonical grid-to-world coordinate system for Yendorian Tales Reborn (M3).
 *
 * Single source of truth shared across ChunkBuilder, BillboardSystem,
 * GridCameraRig, and SceneManager so walls, doors, chests, rails, billboards,
 * and first-person camera align with 0.000 world-unit error.
 *
 * Cell (x, y) occupies:
 *   X in [x * 3.0, (x + 1) * 3.0]
 *   Y in [0.0, 2.0]
 *   Z in [y * 3.0, (y + 1) * 3.0]
 * with center at ((x + 0.5) * 3.0, y, (y + 0.5) * 3.0).
 */

import {
  CELL_WORLD_HEIGHT,
  CELL_WORLD_WIDTH,
  CHUNK_SIZE,
  type GridPoint,
  type Vec3Like,
} from '../engine/types';

/** Corridor cell width & depth in world units (3.0m). */
export const CELL_SIZE = CELL_WORLD_WIDTH;

/** Corridor wall height in world units (2.0m -> exact 1.5:1 wide blobber proportion). */
export const WALL_HEIGHT = CELL_WORLD_HEIGHT;

/** First-person party camera eye elevation above the floor plane (1.05m). */
export const EYE_HEIGHT = 1.05 as const;

export { CHUNK_SIZE };

/**
 * Converts a logical integer (or fractional) grid coordinate `(gridX, gridY)`
 * to its world-space cell center `((gridX + 0.5) * cellSize, y, (gridY + 0.5) * cellSize)`.
 */
export function gridCellToWorld(
  gridX: number,
  gridY: number,
  y = 0,
  cellSize: number = CELL_SIZE,
): Vec3Like {
  const safeCellSize = Number.isFinite(cellSize) && cellSize > 0 ? cellSize : CELL_SIZE;
  const safeX = Number.isFinite(gridX) ? gridX : 0;
  const safeY = Number.isFinite(gridY) ? gridY : 0;
  const safeElev = Number.isFinite(y) ? y : 0;
  return {
    x: (safeX + 0.5) * safeCellSize,
    y: safeElev,
    z: (safeY + 0.5) * safeCellSize,
  };
}

/**
 * Converts world-space `(worldX, worldZ)` coordinates back to the enclosing
 * integer grid cell `{ x, y }` using exact floor division.
 */
export function worldToGridCell(
  worldX: number,
  worldZ: number,
  cellSize: number = CELL_SIZE,
): GridPoint {
  const safeCellSize = Number.isFinite(cellSize) && cellSize > 0 ? cellSize : CELL_SIZE;
  const safeX = Number.isFinite(worldX) ? worldX : 0;
  const safeZ = Number.isFinite(worldZ) ? worldZ : 0;
  return {
    x: Math.floor(safeX / safeCellSize),
    y: Math.floor(safeZ / safeCellSize),
  };
}
