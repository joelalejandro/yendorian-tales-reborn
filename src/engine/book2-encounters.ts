import type {
  DifficultyMode,
  ExtractedEnemyRecord,
  GridPose,
  MusicMood,
  PartyState,
  WorldProgressState,
} from './types';
import { canCastSpell, consumeSpellResources } from './spells';
import type { Book2BlockRecord, Book2WorldJson } from './book2-world';

export interface Book2EncountersJson {
  readonly book: 'book2';
  readonly count: number;
  readonly entries: readonly number[];
}

export interface Book2CityTransportKey {
  readonly id: string;
  readonly name: string;
  readonly blockHint: string;
  readonly pose: GridPose;
}

export const BOOK2_CITY_TRANSPORT_KEYS: readonly Book2CityTransportKey[] = Object.freeze([
  { id: 'port_hope', name: 'Port Hope Gate Key', blockHint: 'PORT HOPE', pose: { x: 172, y: 40, facing: 1 } },
  { id: 'blackwing_mines', name: 'Blackwing Mines Key', blockHint: 'BLACKWING', pose: { x: 180, y: 36, facing: 0 } },
  { id: 'darkmoor', name: 'Darkmoor Citadel Key', blockHint: 'DARKMOOR', pose: { x: 340, y: 60, facing: 1 } },
  { id: 'westwind', name: 'Westwind Harbor Key', blockHint: 'WESTWIND', pose: { x: 480, y: 42, facing: 2 } },
  { id: 'quartz_chamber', name: 'Quartz Chamber Beacon', blockHint: 'QUARTZ', pose: { x: 740, y: 96, facing: 0 } },
]);

export function resolveBook2MusicMood(block: Book2BlockRecord | null): MusicMood {
  if (!block) return 'overworld';
  const upper = block.areaName.toUpperCase();
  if (block.lighting === 'town' || upper.includes('PORT HOPE') || upper.includes('TOWN') || upper.includes('CITY')) {
    return 'town';
  }
  if (block.lighting === 'mine' || block.lighting === 'dungeon' || upper.includes('MINE') || upper.includes('SEWER') || upper.includes('DUNGEON')) {
    return 'mine';
  }
  return 'overworld';
}

export function isSafeTownBlock(block: Book2BlockRecord | null): boolean {
  if (!block) return false;
  if (block.lighting === 'mine' || block.lighting === 'dungeon') return false;
  const upper = block.areaName.toUpperCase();
  if (upper.includes('SEWER') || upper.includes('MINE') || upper.includes('DUNGEON')) {
    return false;
  }
  return block.lighting === 'town' || upper.includes('PORT HOPE');
}

export function rollBook2RegionalEncounter(opts: {
  worldData: Book2WorldJson;
  encounters: Book2EncountersJson;
  enemies: readonly ExtractedEnemyRecord[];
  x: number;
  y: number;
  rng?: () => number;
}): ExtractedEnemyRecord[] {
  const rng = opts.rng ?? Math.random;
  const col = Math.floor(opts.x / Math.max(1, opts.worldData.blockWidth));
  const row = Math.floor(opts.y / Math.max(1, opts.worldData.blockHeight));
  const blockIdx = row * opts.worldData.blockCols + col;
  const block = opts.worldData.blocks[blockIdx] ?? null;

  if (isSafeTownBlock(block) || opts.enemies.length === 0) {
    return [];
  }

  const groupSize = 1 + Math.floor(rng() * 3); // 1..3 regional foes
  const result: ExtractedEnemyRecord[] = [];
  const baseOffset = (blockIdx * 16) % Math.max(1, opts.encounters.entries.length);

  for (let i = 0; i < groupSize; i += 1) {
    const rawId = opts.encounters.entries[(baseOffset + i + Math.floor(rng() * 8)) % opts.encounters.entries.length] ?? 0;
    const enemy =
      opts.enemies.find((e) => e.index === rawId) ??
      opts.enemies[(blockIdx + i) % opts.enemies.length];
    if (enemy) {
      result.push(enemy);
    }
  }
  return result;
}

export function setBook2Marker(
  world: WorldProgressState,
  party: PartyState,
  casterIndex: number,
  pose: GridPose,
  difficulty: DifficultyMode = 'modern',
): { ok: boolean; world: WorldProgressState; party: PartyState; message: string } {
  const caster = party.heroes[casterIndex];
  if (!caster) return { ok: false, world, party, message: 'Invalid caster.' };

  const check = canCastSpell(caster, party, 15, difficulty);
  if (!check.ok) {
    return { ok: false, world, party, message: check.reason ?? 'Cannot cast Marker.' };
  }
  const spent = consumeSpellResources(caster, party, 15, difficulty);
  if (!spent) return { ok: false, world, party, message: 'Failed to cast Marker.' };

  const nextWorld: WorldProgressState = {
    ...world,
    questFlags: {
      ...world.questFlags,
      book2_marker_x: pose.x,
      book2_marker_y: pose.y,
      book2_marker_facing: pose.facing,
    },
  };
  return {
    ok: true,
    world: nextWorld,
    party: spent.party,
    message: `${caster.name} anchored an arcane Marker at (${pose.x}, ${pose.y}).`,
  };
}

export function castBook2FlyOrTeleport(opts: {
  world: WorldProgressState;
  party: PartyState;
  casterIndex: number;
  destinationKeyId?: string;
  useMarker?: boolean;
  difficulty?: DifficultyMode;
}): { ok: boolean; targetPose?: GridPose; party: PartyState; message: string } {
  const difficulty = opts.difficulty ?? 'modern';
  const caster = opts.party.heroes[opts.casterIndex];
  if (!caster) return { ok: false, party: opts.party, message: 'Invalid caster.' };

  const check = canCastSpell(caster, opts.party, 16, difficulty);
  if (!check.ok) {
    return { ok: false, party: opts.party, message: check.reason ?? 'Cannot cast Fly/Teleport.' };
  }

  let targetPose: GridPose | undefined;
  let label = '';

  if (opts.useMarker) {
    const mx = opts.world.questFlags['book2_marker_x'];
    const my = opts.world.questFlags['book2_marker_y'];
    const mf = opts.world.questFlags['book2_marker_facing'];
    if (typeof mx !== 'number' || typeof my !== 'number') {
      return { ok: false, party: opts.party, message: 'No arcane Marker has been set yet.' };
    }
    targetPose = { x: mx, y: my, facing: (typeof mf === 'number' ? mf : 0) as 0 | 1 | 2 | 3 };
    label = `Marker (${mx}, ${my})`;
  } else if (opts.destinationKeyId) {
    const key = BOOK2_CITY_TRANSPORT_KEYS.find((k) => k.id === opts.destinationKeyId);
    if (!key) {
      return { ok: false, party: opts.party, message: `Unknown city transport key "${opts.destinationKeyId}".` };
    }
    targetPose = { ...key.pose };
    label = key.name;
  } else {
    return { ok: false, party: opts.party, message: 'Specify a city key or Marker destination.' };
  }

  const spent = consumeSpellResources(caster, opts.party, 16, difficulty);
  if (!spent) return { ok: false, party: opts.party, message: 'Failed to cast Teleport.' };

  return {
    ok: true,
    targetPose,
    party: spent.party,
    message: `${caster.name} casts Fly / Teleport to ${label}!`,
  };
}
