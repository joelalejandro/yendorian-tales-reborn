import { useEffect, useRef, useState } from 'preact/hooks';
import type {
  AutomapPin,
  GridPose,
  PartyState,
  UnifiedWorldMap,
  WorldProgressState,
} from '../../engine/types';

export interface AutomapPanelProps {
  map: UnifiedWorldMap | null;
  pose: GridPose;
  party: PartyState;
  world: WorldProgressState;
  areaName: string;
  compact?: boolean;
  onAddPin?: (label: string) => void;
  onRemovePin?: (pinId: string) => void;
}

export function AutomapPanel(props: AutomapPanelProps) {
  const { map, pose, party, world, areaName, compact = false, onAddPin, onRemovePin } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pinLabel, setPinLabel] = useState('');

  const bestMapping = party.heroes.reduce((best, h) => Math.max(best, h.skills.mapping), 0);
  const mapPins: AutomapPin[] = map
    ? world.mapPins.filter((p) => p.mapId === map.mapId)
    : [];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !map) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const radius = compact ? 9 : 16;
    const tilePx = compact ? 8 : 11;
    const size = (radius * 2 + 1) * tilePx;
    canvas.width = size;
    canvas.height = size;

    ctx.fillStyle = '#0d1017';
    ctx.fillRect(0, 0, size, size);

    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        const gx = pose.x + dx;
        const gy = pose.y + dy;
        if (gx < 0 || gy < 0 || gx >= map.width || gy >= map.height) continue;

        const cell = map.getCell(gx, gy);
        let fill = '#1c2330';
        if (cell.water) fill = '#1d4f7a';
        else if (cell.kind === 'rail_track') fill = '#9b8352';
        else if (cell.kind === 'rail_broken') fill = '#b8423a';
        else if (cell.kind === 'ore_vein' || cell.kind === 'nuore_vein') fill = '#5bc0eb';
        else if (cell.door || cell.kind === 'door') fill = '#d49a42';
        else if (cell.portal || cell.kind === 'portal' || cell.kind === 'stairs') fill = '#9d6bff';
        else if ((cell.chest || cell.kind === 'chest') && bestMapping >= 15) fill = '#ffd166';
        else if (!cell.passable) fill = '#3b4252';
        else fill = '#2b3344';

        const px = (dx + radius) * tilePx;
        const py = (dy + radius) * tilePx;
        ctx.fillStyle = fill;
        ctx.fillRect(px, py, tilePx - 1, tilePx - 1);
      }
    }

    // Render custom pins
    for (const pin of mapPins) {
      const dx = pin.x - pose.x;
      const dy = pin.y - pose.y;
      if (Math.abs(dx) <= radius && Math.abs(dy) <= radius) {
        const px = (dx + radius) * tilePx + tilePx / 2;
        const py = (dy + radius) * tilePx + tilePx / 2;
        ctx.fillStyle = '#ff6b6b';
        ctx.beginPath();
        ctx.arc(px, py, Math.max(2, tilePx * 0.35), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Render player arrow at center
    const cx = radius * tilePx + tilePx / 2;
    const cy = radius * tilePx + tilePx / 2;
    ctx.fillStyle = '#7dffb3';
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(3, tilePx * 0.4), 0, Math.PI * 2);
    ctx.fill();
  }, [map, pose.x, pose.y, pose.facing, compact, bestMapping, mapPins]);

  return (
    <div class={`automap-panel ${compact ? 'is-compact' : ''}`} data-testid={compact ? 'mini-automap' : 'automap-panel'}>
      {!compact && (
        <div class="automap-header">
          <div>
            <strong>{areaName}</strong> · Position ({pose.x}, {pose.y})
          </div>
          <span class="automap-skill">Mapping Skill: {bestMapping}</span>
        </div>
      )}

      <canvas
        ref={canvasRef}
        class="automap-canvas"
        aria-label={`Automap of ${areaName}`}
      />

      {!compact && onAddPin && (
        <div class="automap-pins-section">
          <form
            class="automap-pin-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!pinLabel.trim()) return;
              onAddPin(pinLabel.trim());
              setPinLabel('');
            }}
          >
            <input
              type="text"
              placeholder="Pin label at current tile..."
              value={pinLabel}
              data-testid="automap-pin-input"
              onInput={(e) => setPinLabel((e.currentTarget as HTMLInputElement).value)}
            />
            <button type="submit" class="btn btn-sm btn-primary" data-testid="automap-add-pin-btn">
              Drop Pin
            </button>
          </form>

          {mapPins.length > 0 && (
            <ul class="automap-pin-list" data-testid="automap-pin-list">
              {mapPins.map((pin) => (
                <li key={pin.id} class="automap-pin-item">
                  <span>
                    📍 <strong>{pin.label}</strong> ({pin.x}, {pin.y})
                  </span>
                  {onRemovePin && (
                    <button
                      type="button"
                      class="btn btn-xs btn-ghost"
                      onClick={() => onRemovePin(pin.id)}
                    >
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
