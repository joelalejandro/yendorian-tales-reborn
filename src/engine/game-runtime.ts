import { signal } from '@preact/signals';
import { CmfPlayer, SfxManager } from '../audio';
import {
  AssetAtlasProvider,
  BillboardSystem,
  ChunkBuilder,
  GridCameraRig,
  HORSE_SPEED_MULTIPLIER,
  MINECART_SPEED_MULTIPLIER,
  SceneManager,
  gridCellToWorld,
  type SyncableBillboardEntity,
} from '../renderer';
import { InputController } from '../ui/state/input';
import {
  SaveManager,
  createDefaultParty,
  createDefaultWorldProgress,
} from './save-manager';
import {
  FACING_VECTORS,
  SAVE_SCHEMA_VERSION,
  type AppScreen,
  type AssetManifest,
  type BookId,
  type CutsceneScript,
  type ExtractedEnemyRecord,
  type Facing,
  type GameSaveData,
  type GridPose,
  type InputAction,
  type LightingProfile,
  type MusicMood,
  type PartyChronicle,
  type PartyState,
  type SaveSlotMeta,
  type Settings,
  type SfxPlayOptions,
  type UnifiedCell,
  type WorldProgressState,
} from './types';
import {
  buildIntroCutsceneScript,
  fetchAssetManifest,
  loadBookEnemies,
  loadWorldMap,
  type LoadedWorldMap,
} from './world-loader';
import { createPrebuiltParty } from './stats-and-skills';
import {
  executeEnemyTurn,
  executeHeroAction,
  getActiveTurn,
  quickRepeatRound,
  resolveLootChest,
  startCombatEncounter,
  type ChestOpenMethod,
  type CombatEncounterState,
  type HeroCombatAction,
} from './combat';
import { BOOK1_EPILOGUE_SCRIPT, BOOK1_PROLOGUE_SCRIPT } from './book1-cutscenes';
import { generateBook1Chronicle } from './book1-quests';
import { BOOK2_ENDING_CUTSCENE } from './book2-cutscenes';
import {
  Book2DialogueEngine,
  generateBook2Chronicle,
  type Book2ConvosJson,
  type Book2NpcsJson,
} from './book2-dialogue';
import { BOOK3_FINALE_CUTSCENE } from './book3-cutscenes';
import {
  Book3DialogueEngine,
  generateBook3Chronicle,
  type Book3ConvosJson,
  type Book3NpcsJson,
} from './book3-dialogue';
import { importPartyFromChronicle } from './party-import';
import { WorldSpawner } from './spawner';
import { WorldManager } from './world-manager';

export type ActiveModal =
  | null
  | 'saves'
  | 'chronicles'
  | 'settings'
  | 'inventory'
  | 'map'
  | 'journal'
  | 'party-creator'
  | 'dialogue'
  | 'gambling'
  | 'stronghold';

function moodForMap(lighting: LightingProfile, mapId: string): MusicMood {
  if (mapId.endsWith(':town') || lighting === 'town') return 'town';
  if (mapId.endsWith(':mine') || lighting === 'mine' || lighting === 'dungeon') return 'mine';
  return 'overworld';
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export class GameRuntime {
  // Reactive UI signals
  readonly screen = signal<AppScreen>('tome');
  readonly activeBook = signal<BookId>('book1');
  readonly mapId = signal<string>('book1:world');
  readonly areaName = signal<string>('Overworld of Yendor');
  readonly pose = signal<GridPose>({ x: 57, y: 51, facing: 2 });
  readonly lightingProfile = signal<LightingProfile>('outdoor');
  readonly torchLit = signal<boolean>(false);
  readonly torchFuel = signal<number>(100);
  private playTimeSeconds = 0;

  readonly party = signal<PartyState>(createDefaultParty());
  readonly worldProgress = signal<WorldProgressState>(createDefaultWorldProgress());
  readonly settings = signal<Settings>(new SaveManager().loadSettings());

  readonly manifest = signal<AssetManifest | null>(null);
  readonly enemies = signal<ExtractedEnemyRecord[]>([]);
  readonly activeCutscene = signal<CutsceneScript | null>(null);
  readonly activeCombat = signal<CombatEncounterState | null>(null);
  readonly activeDialogueNpcId = signal<string | null>(null);
  readonly activeBook23NpcId = signal<number>(1);
  readonly book2Dialogue = signal<Book2DialogueEngine | null>(null);
  readonly book3Dialogue = signal<Book3DialogueEngine | null>(null);

  readonly saveSlots = signal<SaveSlotMeta[]>([]);
  readonly chronicles = signal<PartyChronicle[]>([]);
  readonly activeModal = signal<ActiveModal>(null);
  readonly inspectorOpen = signal<boolean>(false);

  readonly statusLog = signal<string>('Welcome to Yendorian Tales Reborn.');
  readonly webglUnavailable = signal<boolean>(false);
  readonly appError = signal<string | null>(null);

  readonly worldManager = new WorldManager();
  readonly worldSpawner = new WorldSpawner();

  readonly musicMood = signal<MusicMood>('title');
  readonly musicTrack = signal<string>('');
  readonly sfxLast = signal<string>('');
  readonly reverbEnabled = signal<boolean>(false);
  readonly loadedChunks = signal<number>(0);
  readonly entityCount = signal<number>(0);
  readonly onRail = signal<boolean>(false);
  readonly speedMult = signal<number>(1.0);
  readonly currentCell = signal<UnifiedCell | null>(null);
  readonly currentBlockLabel = signal<string>('');
  readonly reducedMotion = signal<boolean>(false);

  // Core subsystems
  readonly saveManager = new SaveManager();
  readonly inputController = new InputController();
  private readonly sceneManager = new SceneManager();
  private readonly chunkBuilder = new ChunkBuilder();
  private readonly billboardSystem = new BillboardSystem();
  private readonly cameraRig = new GridCameraRig({ x: 57, y: 51, facing: 2 });

  private audioContext: AudioContext | null = null;
  private cmfPlayer: CmfPlayer | null = null;
  private sfxManager: SfxManager | null = null;
  private audioUnlocked = false;
  private audioUnlockAttempted = false;

  private stageEl: HTMLElement | null = null;
  private canvasEl: HTMLCanvasElement | null = null;
  private atlasProvider: AssetAtlasProvider | null = null;
  private loadedAtlasBook: BookId | null = null;
  private currentMap: LoadedWorldMap | null = null;
  private activeChronicle: PartyChronicle | null = null;
  private readonly interactiveBillboards = new Map<
    string,
    { kind: 'npc' | 'monster'; npcId: string; dosNpcId?: number; label: string }
  >();

  private rafId = 0;
  private lastFrameTime = 0;
  private disposed = false;
  private resizeObserver: ResizeObserver | null = null;
  private reducedMotionQuery: MediaQueryList | null = null;
  private unsubInput: (() => void) | null = null;
  private mapLoadToken = 0;
  private reverbManualOverride: boolean | null = null;
  private wildernessStepCount = 0;

  private isSafeSettlementArea(map: LoadedWorldMap, x: number, y: number): boolean {
    if (map.mapId === 'book1:town') return true;
    const blockName = map.getBlockInfo?.(x, y)?.name ?? this.areaName.value;
    return /Port Hope|Athaneum|Town of|Village|Saccate|Kylee|Stronghold|Pariah/i.test(blockName);
  }

  async init(stageEl: HTMLElement, canvasEl: HTMLCanvasElement): Promise<void> {
    this.stageEl = stageEl;
    this.canvasEl = canvasEl;

    // Kick off manifest + storage loads immediately before WebGL2 mount/shader compile
    const bootDataPromise = Promise.all([
      this.loadManifest(),
      this.refreshSaves(),
      this.refreshChronicles(),
    ]);

    // Respect prefers-reduced-motion
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion.value = this.reducedMotionQuery.matches;
      this.cameraRig.setReducedMotion(this.reducedMotion.value);
      this.reducedMotionQuery.addEventListener('change', this.onReducedMotionChange);
    }

    // Load persisted settings
    const loadedSettings = this.saveManager.loadSettings();
    this.settings.value = loadedSettings;

    // Mount WebGL2 SceneManager
    const mounted = this.sceneManager.mount(canvasEl, {
      viewportMode: loadedSettings.viewportMode,
    });
    if (!mounted) {
      this.webglUnavailable.value = true;
      canvasEl.dataset['webglReady'] = 'false';
    } else {
      this.webglUnavailable.value = false;
      this.sceneManager.getScene().add(this.chunkBuilder.getGroup());
      this.sceneManager.getScene().add(this.billboardSystem.getGroup());
      this.cameraRig.attachCamera(this.sceneManager.getCamera());
      this.applySettingsToSubsystems(loadedSettings);
      this.syncCanvasSizing();
      this.sceneManager.render();
    }

    // Resize handling
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.syncCanvasSizing());
      this.resizeObserver.observe(stageEl);
    }
    window.addEventListener('resize', this.syncCanvasSizing);

    // Unlock audio on first user gesture
    window.addEventListener('pointerdown', this.handleFirstGesture, { capture: true });
    window.addEventListener('keydown', this.handleFirstGesture, { capture: true });

    // Wire unified input controller
    this.inputController.attach(canvasEl);
    this.unsubInput = this.inputController.subscribe((action) => this.handleInputAction(action));

    // Start render loop
    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
    this.syncDomTelemetry();

    await bootDataPromise;
  }

  async loadManifest(): Promise<void> {
    try {
      const m = await fetchAssetManifest();
      this.manifest.value = m;
      this.appError.value = null;
      if (this.cmfPlayer) {
        this.cmfPlayer.loadCatalog(m.audio.cmf);
      }
      if (this.sfxManager) {
        this.sfxManager.registerCatalog(m.audio.sfx);
      }
    } catch (err) {
      this.appError.value =
        err instanceof Error ? err.message : 'Failed to load game asset manifest.';
    }
  }

  async retryLoad(): Promise<void> {
    this.appError.value = null;
    await this.loadManifest();
    if (!this.appError.value && this.screen.value === 'world') {
      await this.launchBook(this.activeBook.value, this.mapId.value);
    }
  }

  private ensureAudioInitialized(): void {
    if (this.audioContext || typeof window === 'undefined') {
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return;
    }
    try {
      const ctx = new AudioCtx();
      this.audioContext = ctx;
      const s = this.settings.value;

      this.cmfPlayer = new CmfPlayer({
        audioContext: ctx,
        baseUrl: './assets/',
        volume: s.musicVolume,
        muted: s.muted,
      });
      this.sfxManager = new SfxManager({
        audioContext: ctx,
        baseUrl: './assets/',
        volume: s.sfxVolume,
        muted: s.muted,
        dungeonReverb: this.reverbEnabled.value,
      });

      const m = this.manifest.value;
      if (m) {
        this.cmfPlayer.loadCatalog(m.audio.cmf);
        this.sfxManager.registerCatalog(m.audio.sfx);
      }
    } catch {
      // Ignore audio init failures in environments without WebAudio
    }
  }

  private readonly handleFirstGesture = (): void => {
    void this.unlockAudio();
  };

  async unlockAudio(): Promise<void> {
    this.ensureAudioInitialized();
    if (!this.audioContext || !this.cmfPlayer) return;

    if (this.audioContext.state === 'suspended') {
      try {
        await this.audioContext.resume();
      } catch {
        // Retry on next gesture
      }
    }
    await this.cmfPlayer.unlock();

    if (!this.audioUnlocked) {
      this.audioUnlocked = true;
      window.removeEventListener('pointerdown', this.handleFirstGesture, { capture: true });
      window.removeEventListener('keydown', this.handleFirstGesture, { capture: true });

      if (!this.audioUnlockAttempted) {
        this.audioUnlockAttempted = true;
        // Start contextual music for whichever screen is currently active
        await this.playContextualMusic(this.musicMood.value, this.activeBook.value);
      }
    }
  }

  async playContextualMusic(mood: MusicMood, book?: BookId, crossfadeMs = 350): Promise<void> {
    this.musicMood.value = mood;
    this.ensureAudioInitialized();
    if (!this.cmfPlayer) {
      this.syncDomTelemetry();
      return;
    }
    const m = this.manifest.value;
    if (m && !this.cmfPlayer.selectTrackForMood(mood, book)) {
      this.cmfPlayer.loadCatalog(m.audio.cmf);
    }
    const ok = await this.cmfPlayer.setMood(mood, book, crossfadeMs);
    if (ok) {
      this.musicTrack.value = this.cmfPlayer.getCurrentSongId() ?? '';
    }
    this.syncDomTelemetry();
  }

  async playCmfTrack(songId: string): Promise<boolean> {
    await this.unlockAudio();
    if (!this.cmfPlayer) return false;
    const ok = await this.cmfPlayer.play(songId, 250);
    if (ok) {
      this.musicTrack.value = this.cmfPlayer.getCurrentSongId() ?? songId;
      this.syncDomTelemetry();
    }
    return ok;
  }

  stopCmf(): void {
    this.cmfPlayer?.stop();
    this.musicTrack.value = '';
    this.syncDomTelemetry();
  }

  playSfx(sfxId: string, opts?: SfxPlayOptions): boolean {
    this.ensureAudioInitialized();
    if (!this.sfxManager) return false;
    if (this.audioContext && this.audioContext.state === 'suspended') {
      void this.audioContext.resume().catch(() => undefined);
    }
    const ok = this.sfxManager.play(sfxId, opts);
    if (ok) {
      this.sfxLast.value = sfxId;
      this.syncDomTelemetry();
    }
    return ok;
  }

  private playSemanticSfx(kind: 'step' | 'door' | 'chest' | 'mine' | 'bump' | 'spell'): void {
    const m = this.manifest.value;
    if (!m || m.audio.sfx.length === 0) return;
    const bookFilter: 'book2' | 'book3' = this.activeBook.value === 'book3' ? 'book3' : 'book2';
    const pool = m.audio.sfx.filter((s) => s.book === bookFilter);
    const list = pool.length > 0 ? pool : m.audio.sfx;
    const indexMap: Record<typeof kind, number> = {
      step: 0,
      door: 1,
      chest: 2,
      mine: 3,
      bump: 4,
      spell: 5,
    };
    const chosen = list[indexMap[kind] % list.length];
    if (chosen) {
      this.playSfx(chosen.id, { distance: 1.0, pan: 0 });
    }
  }

  async launchBook(
    book: BookId,
    targetMapId?: string,
    targetPose?: GridPose,
    opts?: { preserveProgress?: boolean; autosaveTransition?: boolean },
  ): Promise<void> {
    const token = ++this.mapLoadToken;
    this.appError.value = null;
    this.loadedChunks.value = 0;
    this.syncDomTelemetry();

    let m = this.manifest.value;
    if (!m) {
      await this.loadManifest();
      m = this.manifest.value;
      if (!m) return;
    }

    try {
      // Load book atlases if switching books (graceful fallback if an atlas 404s)
      if (this.loadedAtlasBook !== book || !this.atlasProvider) {
        try {
          const nextAtlas = await AssetAtlasProvider.loadForBook(book, m, './assets/');
          if (token !== this.mapLoadToken) {
            nextAtlas.dispose();
            return;
          }
          this.atlasProvider?.dispose();
          this.atlasProvider = nextAtlas;
          this.loadedAtlasBook = book;
          this.billboardSystem.setTextureProvider(nextAtlas);
        } catch {
          // Keep procedural fallback textures active so WebGL2 continues rendering cleanly
          this.loadedAtlasBook = book;
          this.billboardSystem.setTextureProvider(null);
        }
      }

      const [worldMap, bookEnemies] = await Promise.all([
        loadWorldMap(m, book, targetMapId),
        loadBookEnemies(m, book),
        this.loadBook23Dialogue(m, book),
      ]);
      if (token !== this.mapLoadToken) return;

      if (!opts?.preserveProgress) {
        this.worldProgress.value = createDefaultWorldProgress();
        this.party.value = this.buildInitialPartyWithChronicle();
      }
      worldMap.applyWorldProgress(this.worldProgress.value);

      this.currentMap = worldMap;
      this.enemies.value = bookEnemies;
      this.activeBook.value = book;
      this.mapId.value = worldMap.mapId;

      const spawnPose = targetPose
        ? {
            x: Math.max(0, Math.min(worldMap.width - 1, Math.floor(targetPose.x))),
            y: Math.max(0, Math.min(worldMap.height - 1, Math.floor(targetPose.y))),
            facing: targetPose.facing,
          }
        : worldMap.spawn;

      this.pose.value = spawnPose;

      // Apply lighting & reverb
      const blockInfo = worldMap.getBlockInfo?.(spawnPose.x, spawnPose.y) ?? null;
      const lighting = blockInfo?.lighting ?? worldMap.defaultLighting;
      this.areaName.value = blockInfo?.name || worldMap.label;
      this.currentBlockLabel.value = blockInfo ? `${blockInfo.code} — ${blockInfo.name}` : worldMap.label;
      this.reverbManualOverride = null;
      this.setLightingProfile(lighting);

      // Load chunks & position camera
      const spawnCell = worldMap.getCell(spawnPose.x, spawnPose.y);
      if (spawnCell.door && !spawnCell.door.open) {
        worldMap.setDoorOpen(spawnPose.x, spawnPose.y, true);
      }
      this.chunkBuilder.loadMap(worldMap, this.atlasProvider ?? undefined);
      this.chunkBuilder.updateCenter(spawnPose.x, spawnPose.y);
      if (spawnCell.door) {
        this.chunkBuilder.setDoorOpen(spawnPose.x, spawnPose.y, true, true);
      }
      this.loadedChunks.value = this.chunkBuilder.getLoadedChunkCount();

      this.cameraRig.setGridPose(spawnPose.x, spawnPose.y, spawnPose.facing, true);
      this.cameraRig.resetFreelook();
      this.updateRailAndSpeedState(worldMap.getCell(spawnPose.x, spawnPose.y));

      // Populate visible NPC / monster billboards around the spawn
      this.populateInitialEntities(worldMap, spawnPose, bookEnemies);

      this.activeCutscene.value = null;
      this.screen.value = 'world';
      this.currentCell.value = worldMap.getCell(spawnPose.x, spawnPose.y);
      this.statusLog.value = `Entered ${this.areaName.value}.`;

      if (this.sceneManager.isMounted()) {
        this.syncCanvasSizing();
        this.sceneManager.update(0.016);
        this.sceneManager.render();
      }

      // Music mood crossfade
      const mood = moodForMap(lighting, worldMap.mapId);
      await this.unlockAudio();
      await this.playContextualMusic(mood, book);

      if (opts?.autosaveTransition) {
        await this.triggerAutosave('transition');
      }

      this.syncDomTelemetry();
    } catch (err) {
      this.appError.value =
        err instanceof Error ? err.message : `Failed to load map for ${book}.`;
    }
  }

  private buildInitialPartyWithChronicle(): PartyState {
    const chron = this.activeChronicle;
    if (!chron) return createPrebuiltParty();
    try {
      return importPartyFromChronicle(chron).party;
    } catch {
      return createPrebuiltParty();
    }
  }

  async launchBookWithChronicle(chronicle: PartyChronicle, targetBook: BookId = 'book2'): Promise<void> {
    this.activeChronicle = chronicle;
    this.activeModal.value = null;
    await this.launchBook(targetBook);
    this.statusLog.value = `Imported "${chronicle.partyName}" into ${targetBook}!`;
  }

  getCurrentMap(): LoadedWorldMap | null {
    return this.currentMap;
  }

  async setCustomPartyAndLaunch(customParty: PartyState, book: BookId = 'book1'): Promise<void> {
    this.party.value = structuredClone(customParty);
    this.worldProgress.value = createDefaultWorldProgress();
    this.activeModal.value = null;
    await this.launchBook(book, undefined, undefined, { preserveProgress: true });
    this.statusLog.value = `Party "${customParty.heroes.map((h) => h.name).join(', ')}" enters Yendor!`;
  }

  private async loadBook23Dialogue(manifest: AssetManifest, book: BookId): Promise<void> {
    if (book === 'book1') return;
    if (book === 'book2' && this.book2Dialogue.value) return;
    if (book === 'book3' && this.book3Dialogue.value) return;
    const dataPaths = manifest.books[book].dataPaths;
    const npcsPath = dataPaths['npcs'];
    const convosPath = dataPaths['convos'];
    if (!npcsPath || !convosPath) return;
    try {
      const [npcsRes, convosRes] = await Promise.all([
        fetch(`./assets/${npcsPath.replace(/^\.?\//, '')}`),
        fetch(`./assets/${convosPath.replace(/^\.?\//, '')}`),
      ]);
      if (!npcsRes.ok || !convosRes.ok) return;
      if (book === 'book2') {
        const [npcsJson, convosJson] = (await Promise.all([
          npcsRes.json(),
          convosRes.json(),
        ])) as [Book2NpcsJson, Book2ConvosJson];
        this.book2Dialogue.value = new Book2DialogueEngine(npcsJson, convosJson);
      } else {
        const [npcsJson, convosJson] = (await Promise.all([
          npcsRes.json(),
          convosRes.json(),
        ])) as [Book3NpcsJson, Book3ConvosJson];
        this.book3Dialogue.value = new Book3DialogueEngine(npcsJson, convosJson);
      }
    } catch {
      // Optional fallback to canonical dialogue profile
    }
  }

  openNpcDialogue(npcId: string, book23NpcIndex = 1): void {
    this.activeDialogueNpcId.value = npcId;
    this.activeBook23NpcId.value = book23NpcIndex;
    this.activeModal.value = 'dialogue';
    if (npcId.startsWith('dos_npc_')) {
      this.statusLog.value =
        this.activeBook.value === 'book2' && book23NpcIndex === 1
          ? 'Speaking with the Governor of Port Hope.'
          : 'You stop to converse.';
    } else {
      const label = npcId.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      this.statusLog.value = `Speaking with ${label}.`;
    }
  }

  openGamblingTable(): void {
    this.activeModal.value = 'gambling';
    this.statusLog.value = 'Seated at the Tavern Gambling Table.';
  }

  startBook1Combat(enemyCount = 1): void {
    const pool = this.enemies.value;
    const fallbackEnemy: ExtractedEnemyRecord = {
      index: 1,
      name: 'Cave Goblin',
      subtitle: 'Mine Raider',
      spriteCategory: 2,
      startFrameOffset: 0,
      paletteOrSize: 0,
      health: 18,
      accuracy: 28,
      dexterity: 10,
      absorption: 2,
      damage: 5,
      attackSndIndex: 0,
      projectileImage: 0,
      projectileSndIndex: 0,
      rangedAcc: 0,
      rangedDam: 0,
      specialAttack1: 0,
      projectileAttackType: 0,
      gold: 30,
      ore: 2,
      nuore: 1,
      experience: 55,
      idleMode: 'pingPong',
      immobile: false,
      translucent: false,
      immunityBitmask: 0,
      resistanceBitmask: 0,
    };
    const picked: ExtractedEnemyRecord[] = [];
    for (let i = 0; i < Math.max(1, Math.min(4, enemyCount)); i += 1) {
      picked.push(pool[i % Math.max(1, pool.length)] ?? fallbackEnemy);
    }

    let encounter = startCombatEncounter({
      party: this.party.value,
      enemyRecords: picked,
      difficulty: this.settings.value.difficulty,
    });
    let party = this.party.value;
    // Advance any enemy turns that precede the first hero turn
    let guard = 0;
    while (encounter.status === 'active' && guard < 8) {
      const turn = getActiveTurn(encounter);
      if (!turn || turn.side === 'hero') break;
      guard += 1;
      const res = executeEnemyTurn(encounter, party);
      encounter = res.state;
      party = res.party;
    }

    this.party.value = party;
    this.activeCombat.value = encounter;
    void this.playContextualMusic('combat', this.activeBook.value, 250);
    this.statusLog.value = `Combat started against ${picked.map((e) => e.name).join(', ')}!`;
  }

  performCombatAction(action: HeroCombatAction): void {
    const current = this.activeCombat.value;
    if (!current || current.status !== 'active') return;
    let res = executeHeroAction(current, this.party.value, action);
    let encounter = res.state;
    let party = res.party;

    let guard = 0;
    while (encounter.status === 'active' && guard < 12) {
      const turn = getActiveTurn(encounter);
      if (!turn || turn.side === 'hero') break;
      guard += 1;
      res = executeEnemyTurn(encounter, party);
      encounter = res.state;
      party = res.party;
    }

    this.party.value = party;
    this.activeCombat.value = encounter;
    if (action.type === 'spell') {
      this.spawnDemoSpellLight();
    } else {
      this.playSemanticSfx('step');
    }
  }

  performQuickRepeatRound(): void {
    const current = this.activeCombat.value;
    if (!current || current.status !== 'active') return;
    let res = quickRepeatRound(current, this.party.value);
    let encounter = res.state;
    let party = res.party;

    let guard = 0;
    while (encounter.status === 'active' && guard < 12) {
      const turn = getActiveTurn(encounter);
      if (!turn || turn.side === 'hero') break;
      guard += 1;
      res = executeEnemyTurn(encounter, party);
      encounter = res.state;
      party = res.party;
    }

    this.party.value = party;
    this.activeCombat.value = encounter;
  }

  openCombatLootChest(method: ChestOpenMethod, actorHeroIndex: number): void {
    const current = this.activeCombat.value;
    if (!current) return;
    const res = resolveLootChest(current, this.party.value, method, actorHeroIndex);
    this.party.value = res.party;
    this.activeCombat.value = res.state;
    this.playSemanticSfx('chest');
    this.statusLog.value = res.message;
  }

  closeCombat(): void {
    const current = this.activeCombat.value;
    if (current?.status === 'defeat') {
      this.party.value = {
        ...this.party.value,
        heroes: this.party.value.heroes.map((h) => ({
          ...h,
          hp: Math.max(1, Math.round(h.maxHp * 0.5)),
          statuses: [],
        })),
      };
      this.statusLog.value = 'Recovered in Saccate after defeat.';
    }
    this.activeCombat.value = null;
    const mood = moodForMap(this.lightingProfile.value, this.mapId.value);
    void this.playContextualMusic(mood, this.activeBook.value, 250);
  }

  addAutomapPin(label: string): void {
    const clean = label.trim();
    if (!clean) return;
    const p = this.pose.value;
    const pin = {
      id: `pin-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      mapId: this.mapId.value,
      x: p.x,
      y: p.y,
      label: clean,
    };
    this.worldProgress.value = {
      ...this.worldProgress.value,
      mapPins: [...this.worldProgress.value.mapPins, pin],
    };
    this.statusLog.value = `Pinned "${clean}" at (${p.x}, ${p.y}).`;
  }

  removeAutomapPin(pinId: string): void {
    this.worldProgress.value = {
      ...this.worldProgress.value,
      mapPins: this.worldProgress.value.mapPins.filter((pin) => pin.id !== pinId),
    };
  }

  async playBook1Prologue(): Promise<void> {
    this.activeBook.value = 'book1';
    this.activeCutscene.value = BOOK1_PROLOGUE_SCRIPT;
    this.screen.value = 'cutscene';
    await this.unlockAudio();
    await this.playContextualMusic('cutscene', 'book1', 250);
    this.syncDomTelemetry();
  }

  async triggerBook1Victory(): Promise<PartyChronicle> {
    const chronicle = generateBook1Chronicle(
      this.party.value,
      this.worldProgress.value,
      this.settings.value.difficulty,
      this.playTimeSeconds,
    );
    await this.saveManager.saveChronicle(chronicle);
    await this.refreshChronicles();
    this.activeModal.value = null;
    this.activeCombat.value = null;
    this.activeCutscene.value = BOOK1_EPILOGUE_SCRIPT;
    this.screen.value = 'cutscene';
    this.statusLog.value = 'Book I Completed! Party Chronicle archived for Book II.';
    await this.playContextualMusic('cutscene', 'book1', 250);
    this.syncDomTelemetry();
    return chronicle;
  }

  private populateInitialEntities(
    map: LoadedWorldMap,
    spawn: GridPose,
    enemies: readonly ExtractedEnemyRecord[],
  ): void {
    const specs: SyncableBillboardEntity[] = [];
    const vec = FACING_VECTORS[spawn.facing];

    const aheadX = spawn.x + vec.dx;
    const aheadY = spawn.y + vec.dy;
    const aheadCell =
      aheadX >= 0 && aheadY >= 0 && aheadX < map.width && aheadY < map.height
        ? map.getCell(aheadX, aheadY)
        : null;
    const facingInteractable = Boolean(
      aheadCell &&
        (aheadCell.door ||
          aheadCell.chest ||
          aheadCell.rail ||
          aheadCell.vein ||
          aheadCell.kind === 'door' ||
          aheadCell.kind === 'chest'),
    );

    this.interactiveBillboards.clear();

    // 1. Book II & Book III: render real extracted objectKinds props (trees, oak tables,
    // barrels, beds, chests, and shop counters) directly from world.grid.bin!
    if ((map.book === 'book2' || map.book === 'book3') && map.getObjectPropAt) {
      const radius = 12;
      for (let dy = -radius; dy <= radius; dy += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const gx = spawn.x + dx;
          const gy = spawn.y + dy;
          if (gx < 0 || gy < 0 || gx >= map.width || gy >= map.height) continue;
          if (facingInteractable && gx === aheadX && gy === aheadY) continue;
          const prop = map.getObjectPropAt(gx, gy);
          if (!prop) continue;
          const npcIdAtProp = map.getNpcAt?.(gx, gy) ?? null;
          specs.push({
            id: `prop-${gx}-${gy}`,
            kind: npcIdAtProp ? 'npc' : 'prop',
            gridX: gx,
            gridY: gy,
            spriteId: `cat1_walls:${prop.picIndex}`,
            frameCount: 1,
            idleMode: 'static',
            scale: 0.92,
            height: 1.55,
          });
          if (npcIdAtProp) {
            this.interactiveBillboards.set(`${gx},${gy}`, {
              kind: 'npc',
              npcId: `dos_npc_${npcIdAtProp}`,
              dosNpcId: npcIdAtProp,
              label: `NPC #${npcIdAtProp}`,
            });
          }
          if (specs.length >= 44) break;
        }
        if (specs.length >= 44) break;
      }

      // Outside safe towns (e.g. Blackwing Mine, Torchlight Mine, wilderness islands), also populate
      // regional stage-appropriate animated monsters on nearby passable cells so they can be engaged spatially!
      if (!this.isSafeSettlementArea(map, spawn.x, spawn.y) && enemies.length > 0) {
        const perpX = -vec.dy;
        const perpY = vec.dx;
        const monsterSpots = facingInteractable
          ? [
              { x: spawn.x + perpX * 2, y: spawn.y + perpY * 2 },
              { x: spawn.x - perpX * 2, y: spawn.y - perpY * 2 },
            ]
          : [
              { x: spawn.x + vec.dx * 2, y: spawn.y + vec.dy * 2 },
              { x: spawn.x + vec.dx * 3 + perpX, y: spawn.y + vec.dy * 3 + perpY },
            ];
        const stagePool = [...enemies]
          .filter((e) => e.health > 0 && e.health <= 85)
          .sort((a, b) => a.health - b.health);
        const pool = stagePool.length > 0 ? stagePool : enemies;
        let mIdx = 0;
        for (const pos of monsterSpots) {
          if (pos.x < 0 || pos.y < 0 || pos.x >= map.width || pos.y >= map.height) continue;
          if (!map.getCell(pos.x, pos.y).passable) continue;
          if (this.interactiveBillboards.has(`${pos.x},${pos.y}`)) continue;
          const enemy = pool[(Math.abs(pos.x * 7 + pos.y * 13) + mIdx) % pool.length];
          if (!enemy) continue;
          const atlasAlias =
            enemy.spriteCategory === 3 ? 'cat3_monsters_wide' : 'cat2_monsters_narrow';
          specs.push({
            id: `wild-enemy-${pos.x}-${pos.y}`,
            kind: 'monster',
            gridX: pos.x,
            gridY: pos.y,
            spriteId: `${atlasAlias}:${enemy.startFrameOffset}`,
            frameCount: 10,
            idleMode: enemy.idleMode,
            scale: 0.78,
            translucent: enemy.translucent,
            height: 1.65,
          });
          this.interactiveBillboards.set(`${pos.x},${pos.y}`, {
            kind: 'monster',
            npcId: '',
            label: enemy.name,
          });
          mIdx += 1;
        }
      }
    } else if (map.book === 'book1' && map.mapId === 'book1:town') {
      // Book I Towns: render canonical named Book I NPCs from WorldSpawner
      for (const npc of this.worldSpawner.getNpcsForMap(map.mapId)) {
        if (Math.abs(npc.x - spawn.x) <= 18 && Math.abs(npc.y - spawn.y) <= 18) {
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
          this.interactiveBillboards.set(`${npc.x},${npc.y}`, {
            kind: 'npc',
            npcId: npc.npcId,
            label: npc.name,
          });
        }
      }
    } else {
      // Book I Overworld & Mines: place early-stage regional monsters on nearby passable cells
      const perpX = -vec.dy;
      const perpY = vec.dx;
      const candidates: Array<{ x: number; y: number }> = facingInteractable
        ? [
            { x: spawn.x + perpX * 2, y: spawn.y + perpY * 2 },
            { x: spawn.x - perpX * 2, y: spawn.y - perpY * 2 },
            { x: spawn.x - vec.dx * 2, y: spawn.y - vec.dy * 2 },
          ]
        : [
            { x: spawn.x + vec.dx * 3 + perpX, y: spawn.y + vec.dy * 3 + perpY },
            { x: spawn.x + vec.dx * 2, y: spawn.y + vec.dy * 2 },
            { x: spawn.x - perpX * 2, y: spawn.y - perpY * 2 },
          ];
      const earlyMonsters = [...enemies]
        .filter((e) => e.health > 0 && e.health <= 60)
        .sort((a, b) => a.health - b.health);
      const pool = earlyMonsters.length > 0 ? earlyMonsters : enemies;
      let placedCount = 0;
      for (const pos of candidates) {
        if (pos.x < 0 || pos.y < 0 || pos.x >= map.width || pos.y >= map.height) continue;
        if (!map.getCell(pos.x, pos.y).passable) continue;
        const enemy = pool[placedCount % Math.max(1, pool.length)];
        if (enemy) {
          const atlasAlias =
            enemy.spriteCategory === 3 ? 'cat3_monsters_wide' : 'cat2_monsters_narrow';
          specs.push({
            id: `enemy-${enemy.index}-${placedCount}`,
            kind: 'monster',
            gridX: pos.x,
            gridY: pos.y,
            spriteId: `${atlasAlias}:${enemy.startFrameOffset}`,
            frameCount: 10,
            idleMode: 'static',
            scale: 0.72,
            translucent: enemy.translucent,
            height: 1.65,
          });
          this.interactiveBillboards.set(`${pos.x},${pos.y}`, {
            kind: 'monster',
            npcId: '',
            label: enemy.name,
          });
          placedCount += 1;
        }
      }
    }

    // Guarantee at least 1 billboard entity in sparse test teleports (behind player if facing interactable)
    if (specs.length === 0) {
      const fbDir = facingInteractable ? -1 : 1;
      const fx = Math.max(0, Math.min(map.width - 1, spawn.x + vec.dx * fbDir * 2));
      const fy = Math.max(0, Math.min(map.height - 1, spawn.y + vec.dy * fbDir * 2));
      const early = [...enemies].sort((a, b) => a.health - b.health)[0];
      const atlas = early?.spriteCategory === 3 ? 'cat3_monsters_wide' : 'cat2_monsters_narrow';
      specs.push({
        id: 'fallback-entity-0',
        kind: map.mapId === 'book1:town' ? 'npc' : 'monster',
        gridX: fx,
        gridY: fy,
        spriteId: early ? `${atlas}:${early.startFrameOffset}` : 'cat2_monsters_narrow:0',
        frameCount: 10,
        idleMode: map.book === 'book1' ? 'static' : (early?.idleMode ?? 'pingPong'),
      });
    }

    this.billboardSystem.syncEntities(specs);
    this.entityCount.value = this.billboardSystem.getEntityCount();
  }

  async startIntroCutscene(book: BookId): Promise<void> {
    let m = this.manifest.value;
    if (!m) {
      await this.loadManifest();
      m = this.manifest.value;
      if (!m) return;
    }
    this.activeBook.value = book;
    const script = buildIntroCutsceneScript(m, book);
    this.activeCutscene.value = script;
    this.screen.value = 'cutscene';
    await this.unlockAudio();
    await this.playContextualMusic('cutscene', book, 250);
    this.syncDomTelemetry();
  }

  async triggerBook2Victory(): Promise<PartyChronicle> {
    const chronicle = generateBook2Chronicle(
      this.party.value,
      this.worldProgress.value,
      this.settings.value.difficulty,
      this.playTimeSeconds,
    );
    await this.saveManager.saveChronicle(chronicle);
    await this.refreshChronicles();
    this.activeModal.value = null;
    this.activeCombat.value = null;
    this.activeCutscene.value = BOOK2_ENDING_CUTSCENE;
    this.screen.value = 'cutscene';
    this.statusLog.value = 'Chapter 2 Completed! Party Chronicle archived for Tyrants of Thaine.';
    await this.playContextualMusic('cutscene', 'book2', 250);
    this.syncDomTelemetry();
    return chronicle;
  }

  async triggerBook3Victory(): Promise<PartyChronicle> {
    const chronicle = generateBook3Chronicle(
      this.party.value,
      this.worldProgress.value,
      this.settings.value.difficulty,
      this.playTimeSeconds,
    );
    await this.saveManager.saveChronicle(chronicle);
    await this.refreshChronicles();
    this.activeModal.value = null;
    this.activeCombat.value = null;
    this.activeCutscene.value = BOOK3_FINALE_CUTSCENE;
    this.screen.value = 'cutscene';
    this.statusLog.value = 'The Tyrants of Thaine defeated! Trilogy Champion Chronicle archived.';
    await this.playContextualMusic('cutscene', 'book3', 250);
    this.syncDomTelemetry();
    return chronicle;
  }

  async finishCutscene(): Promise<void> {
    const scriptId = this.activeCutscene.value?.id;
    const book = this.activeCutscene.value?.book ?? this.activeBook.value;
    this.activeCutscene.value = null;
    if (
      scriptId === 'book1:epilogue' ||
      scriptId === 'book2:epilogue' ||
      scriptId === 'book3:epilogue'
    ) {
      await this.returnToTome();
      return;
    }
    await this.launchBook(book);
  }

  async returnToTome(): Promise<void> {
    this.activeModal.value = null;
    this.inspectorOpen.value = false;
    this.activeCutscene.value = null;
    this.screen.value = 'tome';
    await this.playContextualMusic('title', this.activeBook.value, 300);
    await this.refreshSaves();
    this.syncDomTelemetry();
  }

  async teleport(
    book: BookId,
    targetMapId: string,
    x: number,
    y: number,
    facing: Facing,
  ): Promise<string | null> {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isInteger(x) || !Number.isInteger(y)) {
      return 'Coordinates must be finite integers.';
    }

    const m = this.manifest.value;
    if (!m) {
      return 'Asset manifest is not loaded.';
    }

    const bookManifest = m.books[book];
    const mapEntry = bookManifest.maps.find((entry) => entry.id === targetMapId) ?? bookManifest.maps[0];
    if (!mapEntry) {
      return `Unknown map "${targetMapId}" for ${book}.`;
    }

    if (x < 0 || y < 0 || x >= mapEntry.width || y >= mapEntry.height) {
      return `Coordinates (${x}, ${y}) are out of bounds for ${mapEntry.id} (${mapEntry.width}×${mapEntry.height}).`;
    }

    const mapChanged = this.activeBook.value !== book || this.mapId.value !== mapEntry.id;

    if (mapChanged || !this.currentMap) {
      await this.launchBook(book, mapEntry.id, { x, y, facing }, {
        preserveProgress: true,
        autosaveTransition: true,
      });
      return null;
    }

    // Same-map teleport
    this.pose.value = { x, y, facing };
    this.cameraRig.setGridPose(x, y, facing, true);
    this.cameraRig.resetFreelook();
    this.chunkBuilder.updateCenter(x, y);
    this.loadedChunks.value = this.chunkBuilder.getLoadedChunkCount();

    const cell = this.currentMap.getCell(x, y);
    if (cell.door && !cell.door.open) {
      this.currentMap.setDoorOpen(x, y, true);
      this.chunkBuilder.setDoorOpen(x, y, true, true);
    }
    this.currentCell.value = this.currentMap.getCell(x, y);
    this.updateRailAndSpeedState(this.currentCell.value);

    const blockInfo = this.currentMap.getBlockInfo?.(x, y) ?? null;
    if (blockInfo) {
      this.areaName.value = blockInfo.name;
      this.currentBlockLabel.value = `${blockInfo.code} — ${blockInfo.name}`;
      if (blockInfo.lighting !== this.lightingProfile.value) {
        this.setLightingProfile(blockInfo.lighting);
      }
    }

    if (this.sceneManager.isMounted()) {
      this.sceneManager.update(0.016);
      this.sceneManager.render();
    }
    this.syncDomTelemetry();
    return null;
  }

  setLightingProfile(profile: LightingProfile): void {
    this.lightingProfile.value = profile;
    this.sceneManager.setLightingProfile(profile);
    const shouldReverb =
      this.reverbManualOverride !== null
        ? this.reverbManualOverride
        : this.settings.value.dungeonReverb && (profile === 'mine' || profile === 'dungeon');
    this.reverbEnabled.value = shouldReverb;
    this.sfxManager?.setDungeonReverb(shouldReverb);
    this.syncDomTelemetry();
  }

  setTorchLit(lit: boolean): void {
    this.torchLit.value = lit;
    this.sceneManager.setTorchEnabled(lit);
    if (this.sceneManager.isMounted()) {
      this.sceneManager.update(0.016);
      this.sceneManager.render();
    }
    this.syncDomTelemetry();
  }

  setDungeonReverbOverride(enabled: boolean): void {
    this.reverbManualOverride = enabled;
    this.reverbEnabled.value = enabled;
    this.ensureAudioInitialized();
    this.sfxManager?.setDungeonReverb(enabled);
    this.updateSettings({ dungeonReverb: enabled });
    this.syncDomTelemetry();
  }

  setHasMineCart(enabled: boolean): void {
    const nextParty: PartyState = {
      ...this.party.value,
      hasMineCart: enabled,
      ridingMineCart: enabled ? this.party.value.ridingMineCart : false,
    };
    this.party.value = nextParty;
    if (this.currentMap) {
      const p = this.pose.value;
      this.updateRailAndSpeedState(this.currentMap.getCell(p.x, p.y));
    }
    this.syncDomTelemetry();
  }

  setHasMiningTools(enabled: boolean): void {
    this.party.value = {
      ...this.party.value,
      hasMiningTools: enabled,
    };
    this.syncDomTelemetry();
  }

  spawnDemoSpellLight(): void {
    const p = this.pose.value;
    const vec = FACING_VECTORS[p.facing];
    const worldPos = gridCellToWorld(p.x + vec.dx * 0.45, p.y + vec.dy * 0.45);
    this.sceneManager.spawnSpellLight(
      { x: worldPos.x, y: 1.25, z: worldPos.z },
      0x88ddff,
      1150,
      { intensity: 40, distance: 16 },
    );
    this.playSemanticSfx('spell');
    if (this.sceneManager.isMounted()) {
      this.sceneManager.update(0.016);
      this.sceneManager.render();
    }
  }

  spawnDemoProjectile(): void {
    const p = this.pose.value;
    const vec = FACING_VECTORS[p.facing];
    const fromWorld = gridCellToWorld(p.x, p.y);
    const toWorld = gridCellToWorld(p.x + vec.dx * 4, p.y + vec.dy * 4);
    this.billboardSystem.spawnProjectile(
      { x: fromWorld.x, y: 1.05, z: fromWorld.z },
      { x: toWorld.x, y: 1.05, z: toWorld.z },
      'fireball',
      0xff6622,
      8.0,
    );
    this.playSemanticSfx('spell');
    if (this.sceneManager.isMounted()) {
      this.billboardSystem.update(0.016, this.sceneManager.getCamera());
      this.sceneManager.render();
    }
  }

  updateSettings(patch: Partial<Settings>): void {
    if (
      patch.musicVolume !== undefined ||
      patch.sfxVolume !== undefined ||
      patch.muted !== undefined ||
      patch.dungeonReverb !== undefined
    ) {
      this.ensureAudioInitialized();
    }
    const next = this.saveManager.saveSettings({
      ...this.settings.value,
      ...patch,
    });
    this.settings.value = next;
    this.applySettingsToSubsystems(next);
    this.syncCanvasSizing();
    this.syncDomTelemetry();
  }

  resetSettings(): void {
    const defaults = this.saveManager.resetSettings();
    this.settings.value = defaults;
    this.reverbManualOverride = null;
    this.applySettingsToSubsystems(defaults);
    this.syncCanvasSizing();
    this.syncDomTelemetry();
  }

  private applySettingsToSubsystems(s: Settings): void {
    this.cameraRig.setClassicStep(s.classicStep);
    this.cameraRig.setHeadBobEnabled(s.headBob);
    this.sceneManager.setCrtEnabled(s.crtScanlines);

    const profile = this.lightingProfile.value;
    const shouldReverb =
      this.reverbManualOverride !== null
        ? this.reverbManualOverride
        : s.dungeonReverb && (profile === 'mine' || profile === 'dungeon');
    this.reverbEnabled.value = shouldReverb;

    this.cmfPlayer?.setVolume(s.musicVolume);
    this.cmfPlayer?.setMuted(s.muted);
    this.sfxManager?.setVolume(s.sfxVolume);
    this.sfxManager?.setMuted(s.muted);
    this.sfxManager?.setDungeonReverb(shouldReverb);
  }

  toggleMute(): void {
    this.ensureAudioInitialized();
    this.updateSettings({ muted: !this.settings.value.muted });
  }

  selectHero(index: 0 | 1 | 2 | 3): void {
    if (index < 0 || index >= this.party.value.heroes.length) return;
    this.party.value = {
      ...this.party.value,
      activeHeroIndex: index,
    };
    this.syncDomTelemetry();
  }

  buildSaveSnapshot(): GameSaveData {
    return {
      schemaVersion: SAVE_SCHEMA_VERSION,
      book: this.activeBook.value,
      mapId: this.mapId.value,
      areaName: this.areaName.value,
      pose: { ...this.pose.value },
      torchLit: this.torchLit.value,
      torchFuel: this.torchFuel.value,
      playTimeSeconds: Math.floor(this.playTimeSeconds),
      savedAt: new Date().toISOString(),
      party: structuredClone(this.party.value),
      world: structuredClone(this.worldProgress.value),
      settings: { ...this.settings.value },
    };
  }

  async refreshSaves(): Promise<void> {
    this.saveSlots.value = await this.saveManager.listSaves();
  }

  async refreshChronicles(): Promise<void> {
    this.chronicles.value = await this.saveManager.listChronicles();
  }

  async createManualSave(name: string): Promise<void> {
    const snapshot = this.buildSaveSnapshot();
    const slot = await this.saveManager.saveManual(name, snapshot);
    await this.refreshSaves();
    this.statusLog.value = `Saved game "${slot.meta.name}".`;
  }

  async triggerAutosave(reason: 'transition' | 'rest'): Promise<void> {
    const snapshot = this.buildSaveSnapshot();
    await this.saveManager.saveAutosave(reason, snapshot);
    await this.refreshSaves();
    if (reason === 'rest') {
      this.statusLog.value = 'Party rested. Autosave recorded.';
    }
  }

  async loadSaveSlot(slotId: string): Promise<void> {
    this.loadedChunks.value = 0;
    this.syncDomTelemetry();
    const slot = await this.saveManager.loadSave(slotId);
    if (!slot) {
      this.loadedChunks.value = this.chunkBuilder.getLoadedChunkCount();
      this.syncDomTelemetry();
      return;
    }
    await this.applySaveData(slot.data);
  }

  async continueLatestSave(): Promise<void> {
    this.loadedChunks.value = 0;
    this.syncDomTelemetry();
    const latest = await this.saveManager.getLatestSave();
    if (!latest) {
      this.loadedChunks.value = this.chunkBuilder.getLoadedChunkCount();
      this.syncDomTelemetry();
      return;
    }
    await this.applySaveData(latest.data);
  }

  async applySaveData(data: GameSaveData): Promise<void> {
    this.party.value = structuredClone(data.party);
    this.worldProgress.value = structuredClone(data.world);
    this.torchFuel.value = data.torchFuel;
    this.playTimeSeconds = data.playTimeSeconds;
    this.updateSettings(data.settings);

    await this.launchBook(data.book, data.mapId, data.pose, { preserveProgress: true });
    this.setTorchLit(data.torchLit);
    this.activeModal.value = null;
    this.statusLog.value = `Loaded save at ${data.areaName}.`;
  }

  async deleteSaveSlot(slotId: string): Promise<void> {
    await this.saveManager.deleteSave(slotId);
    await this.refreshSaves();
  }

  async importSaveIntoSlots(rawJson: string, slotName?: string): Promise<void> {
    const validated = this.saveManager.importJson(rawJson);
    const label = slotName?.replace(/\.json$/i, '').trim() || `Imported (${validated.areaName})`;
    await this.saveManager.saveManual(label, validated);
    await this.refreshSaves();
  }

  async importSaveAndLoad(rawJson: string, slotName?: string): Promise<void> {
    const validated = this.saveManager.importJson(rawJson);
    const label = slotName?.replace(/\.json$/i, '').trim() || `Imported (${validated.areaName})`;
    await this.saveManager.saveManual(label, validated);
    await this.refreshSaves();
    await this.applySaveData(validated);
  }

  async createChronicleFromParty(partyName?: string): Promise<PartyChronicle> {
    const p = this.party.value;
    const chronicle: PartyChronicle = {
      schemaVersion: 1,
      id: `chronicle-${this.activeBook.value}-${Date.now()}`,
      partyName: partyName?.trim() || 'Companions of Yendor',
      completedBook: this.activeBook.value,
      completedAt: new Date().toISOString(),
      difficulty: this.settings.value.difficulty,
      playTimeSeconds: Math.floor(this.playTimeSeconds),
      heroes: p.heroes.map((h) => ({
        name: h.name,
        gender: h.gender,
        characterClass: h.characterClass,
        portraitId: h.portraitId,
        finalLevel: h.level,
        heirloomBonus: { str: 1 },
      })),
      deeds: [`Explored ${this.areaName.value}`],
    };
    await this.saveManager.saveChronicle(chronicle);
    await this.refreshChronicles();
    return chronicle;
  }

  async importChronicle(rawJson: string): Promise<PartyChronicle> {
    const validated = this.saveManager.importChronicleJson(rawJson);
    await this.saveManager.saveChronicle(validated);
    await this.refreshChronicles();
    return validated;
  }

  selectChronicle(chronicle: PartyChronicle): void {
    this.activeChronicle = chronicle;
    this.statusLog.value = `Selected Party Chronicle "${chronicle.partyName}".`;
  }

  handleInputAction(action: InputAction): void {
    void this.unlockAudio();

    if (action.type === 'cancel') {
      if (this.screen.value === 'cutscene') {
        void this.finishCutscene();
        return;
      }
      if (this.activeModal.value !== null) {
        this.activeModal.value = null;
        return;
      }
      if (this.inspectorOpen.value) {
        this.inspectorOpen.value = false;
        return;
      }
      return;
    }

    if (action.type === 'toggleInspector') {
      this.inspectorOpen.value = !this.inspectorOpen.value;
      return;
    }

    if (this.screen.value !== 'world') {
      return;
    }

    switch (action.type) {
      case 'moveForward':
        this.stepRelative(0);
        break;
      case 'moveBack':
        this.stepRelative(2);
        break;
      case 'strafeRight':
        this.stepRelative(1);
        break;
      case 'strafeLeft':
        this.stepRelative(3);
        break;
      case 'turnLeft':
        this.turn(-1);
        break;
      case 'turnRight':
        this.turn(1);
        break;
      case 'interact':
        this.interactAhead();
        break;
      case 'selectHero':
        this.selectHero(action.heroIndex);
        break;
      case 'toggleInventory':
        this.activeModal.value = this.activeModal.value === 'inventory' ? null : 'inventory';
        break;
      case 'toggleMap':
        this.activeModal.value = this.activeModal.value === 'map' ? null : 'map';
        break;
      case 'toggleJournal':
        this.activeModal.value = this.activeModal.value === 'journal' ? null : 'journal';
        break;
      case 'freelookStart':
        this.cameraRig.setFreelook(true, 0, 0);
        this.syncDomTelemetry();
        break;
      case 'freelookMove': {
        const dYaw = -action.deltaX * 0.0055;
        const dPitch = -action.deltaY * 0.0045;
        this.cameraRig.setFreelook(true, dYaw, dPitch);
        this.syncDomTelemetry();
        break;
      }
      case 'freelookEnd':
        this.cameraRig.setFreelook(false);
        this.syncDomTelemetry();
        break;
    }
  }

  private turn(dir: -1 | 1): void {
    const cur = this.pose.value;
    const nextFacing = (((cur.facing + dir) % 4) + 4) % 4 as Facing;
    this.pose.value = { x: cur.x, y: cur.y, facing: nextFacing };
    this.cameraRig.setGridPose(cur.x, cur.y, nextFacing);
    this.syncDomTelemetry();
  }

  private stepRelative(facingOffset: 0 | 1 | 2 | 3): void {
    const map = this.currentMap;
    if (!map) return;

    const cur = this.pose.value;
    const moveDir = ((cur.facing + facingOffset) % 4) as Facing;
    const vec = FACING_VECTORS[moveDir];
    const nx = cur.x + vec.dx;
    const ny = cur.y + vec.dy;

    if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) {
      this.playSemanticSfx('bump');
      return;
    }

    const nextCell = map.getCell(nx, ny);
    const canEnterWater = !nextCell.water || this.party.value.hasBoat;
    if (!nextCell.passable || !canEnterWater) {
      this.playSemanticSfx('bump');
      return;
    }

    this.pose.value = { x: nx, y: ny, facing: cur.facing };
    this.updateRailAndSpeedState(nextCell);
    this.cameraRig.setGridPose(nx, ny, cur.facing);
    this.chunkBuilder.updateCenter(nx, ny);
    this.loadedChunks.value = this.chunkBuilder.getLoadedChunkCount();
    this.currentCell.value = nextCell;
    this.playSemanticSfx('step');

    const blockInfo = map.getBlockInfo?.(nx, ny) ?? null;
    if (blockInfo) {
      this.areaName.value = blockInfo.name;
      this.currentBlockLabel.value = `${blockInfo.code} — ${blockInfo.name}`;
      if (blockInfo.lighting !== this.lightingProfile.value) {
        this.setLightingProfile(blockInfo.lighting);
      }
    }

    // Stream surrounding 3D objectKinds props / NPCs around the new cell
    if (map.book === 'book2' || map.book === 'book3' || map.mapId === 'book1:town') {
      this.populateInitialEntities(map, { x: nx, y: ny, facing: cur.facing }, this.enemies.value);
    }

    // Authentic DOS spatial 0x1000 NPC encounter when stepping onto an NPC cell (e.g. Governor's table, shop counters)
    const steppedDosNpc = map.getNpcAt?.(nx, ny) ?? null;
    if (steppedDosNpc !== null) {
      this.openNpcDialogue(`dos_npc_${steppedDosNpc}`, steppedDosNpc);
      this.syncDomTelemetry();
      return;
    }
    const steppedBook1Npc = this.worldSpawner.findNpcAt(map.mapId, nx, ny);
    if (steppedBook1Npc) {
      this.openNpcDialogue(steppedBook1Npc.npcId);
      this.syncDomTelemetry();
      return;
    }

    // Trigger resolved portal transition if stepped onto a portal cell
    if (nextCell.portal) {
      this.wildernessStepCount = 0;
      const target = nextCell.portal;
      const targetBook = target.targetMapId.startsWith('book2')
        ? 'book2'
        : target.targetMapId.startsWith('book3')
          ? 'book3'
          : 'book1';
      void this.launchBook(
        targetBook,
        target.targetMapId,
        {
          x: target.targetX,
          y: target.targetY,
          facing: target.targetFacing ?? cur.facing,
        },
        { preserveProgress: true, autosaveTransition: true },
      );
      return;
    }

    // Regional monster patrol encounter outside safe settlements (dungeons, mines, wilderness)
    if (this.isSafeSettlementArea(map, nx, ny)) {
      this.wildernessStepCount = 0;
    } else if (!this.activeCombat.value && !this.activeModal.value) {
      this.wildernessStepCount += 1;
      if (this.wildernessStepCount >= 24) {
        this.wildernessStepCount = 0;
        this.startBook1Combat(1);
      }
    }

    this.syncDomTelemetry();
  }

  private updateRailAndSpeedState(cell: UnifiedCell): void {
    const isOnRail = this.party.value.hasMineCart && cell.kind === 'rail_track';
    this.onRail.value = isOnRail;
    this.cameraRig.setRailMode(isOnRail);

    let mult = 1.0;
    if (isOnRail) {
      mult = MINECART_SPEED_MULTIPLIER;
    } else if (this.party.value.hasHorse && this.lightingProfile.value === 'outdoor') {
      mult = HORSE_SPEED_MULTIPLIER;
    }
    this.speedMult.value = mult;
    this.cameraRig.setSpeedMultiplier(mult);

    if (this.party.value.ridingMineCart !== isOnRail) {
      this.party.value = { ...this.party.value, ridingMineCart: isOnRail };
    }
  }

  private interactAhead(): void {
    const map = this.currentMap;
    if (!map) return;

    const cur = this.pose.value;
    const vec = FACING_VECTORS[cur.facing];
    const tx = cur.x + vec.dx;
    const ty = cur.y + vec.dy;
    if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) {
      return;
    }

    const target = map.getCell(tx, ty);
    const coordKey = `${map.mapId}:${tx},${ty}`;

    if (target.door || target.kind === 'door') {
      if (target.door?.locked) {
        this.playSemanticSfx('bump');
        this.statusLog.value = 'This door is locked.';
        return;
      }
      const nextOpen = !(target.door?.open ?? false);
      map.setDoorOpen(tx, ty, nextOpen);
      this.chunkBuilder.setDoorOpen(tx, ty, nextOpen);
      if (nextOpen && !this.worldProgress.value.unlockedDoorKeys.includes(coordKey)) {
        this.worldProgress.value = {
          ...this.worldProgress.value,
          unlockedDoorKeys: [...this.worldProgress.value.unlockedDoorKeys, coordKey],
        };
      }
      this.playSemanticSfx('door');
      this.statusLog.value = nextOpen ? 'Opened the door ahead.' : 'Closed the door ahead.';
      return;
    }

    if (target.chest || target.kind === 'chest') {
      const chestId = map.openChest(tx, ty);
      if (chestId !== null) {
        this.chunkBuilder.markCellDirty(tx, ty);
        if (!this.worldProgress.value.openedChestIds.includes(chestId)) {
          this.worldProgress.value = {
            ...this.worldProgress.value,
            openedChestIds: [...this.worldProgress.value.openedChestIds, chestId],
          };
        }
        this.party.value = { ...this.party.value, gold: this.party.value.gold + 50 };
        this.playSemanticSfx('chest');
        this.statusLog.value = `Opened treasure chest #${chestId} and found loot!`;
      } else {
        this.statusLog.value = 'This chest is already empty.';
      }
      return;
    }

    if (target.kind === 'rail_broken' || target.rail?.broken) {
      if (!this.party.value.hasMiningTools) {
        this.playSemanticSfx('bump');
        this.statusLog.value = 'Mining tools are required to repair this broken rail track.';
        return;
      }
      if (map.repairRail(tx, ty)) {
        this.chunkBuilder.markCellDirty(tx, ty);
        if (!this.worldProgress.value.repairedRailKeys.includes(coordKey)) {
          this.worldProgress.value = {
            ...this.worldProgress.value,
            repairedRailKeys: [...this.worldProgress.value.repairedRailKeys, coordKey],
          };
        }
        this.playSemanticSfx('mine');
        this.statusLog.value = 'Repaired broken minecart rail track!';
      }
      return;
    }

    if (target.kind === 'ore_vein' || target.kind === 'nuore_vein' || target.vein) {
      if (!this.party.value.hasMiningTools) {
        this.playSemanticSfx('bump');
        this.statusLog.value = 'Mining tools are required to extract ore from this vein.';
        return;
      }
      const oreType = map.depleteVein(tx, ty);
      if (oreType) {
        this.chunkBuilder.markCellDirty(tx, ty);
        if (!this.worldProgress.value.depletedVeinKeys.includes(coordKey)) {
          this.worldProgress.value = {
            ...this.worldProgress.value,
            depletedVeinKeys: [...this.worldProgress.value.depletedVeinKeys, coordKey],
          };
        }
        this.party.value = {
          ...this.party.value,
          ore: {
            ...this.party.value.ore,
            [oreType]: this.party.value.ore[oreType] + 1,
          },
        };
        this.playSemanticSfx('mine');
        this.statusLog.value =
          oreType === 'nuore'
            ? 'Extracted glowing Nuore crystal from the vein!'
            : `Mined ${oreType} ore from the wall vein.`;
      } else {
        this.statusLog.value = 'This ore vein is depleted.';
      }
      return;
    }

    const dosNpcAhead = map.getNpcAt?.(tx, ty) ?? map.getNpcAt?.(cur.x, cur.y) ?? null;
    if (dosNpcAhead !== null) {
      this.openNpcDialogue(`dos_npc_${dosNpcAhead}`, dosNpcAhead);
      return;
    }

    const billboardAhead = this.interactiveBillboards.get(`${tx},${ty}`);
    if (billboardAhead) {
      if (billboardAhead.kind === 'npc') {
        this.openNpcDialogue(billboardAhead.npcId, billboardAhead.dosNpcId ?? 1);
      } else {
        this.startBook1Combat(1);
      }
      return;
    }

    if (target.portal) {
      const dest = target.portal;
      const targetBook = dest.targetMapId.startsWith('book2')
        ? 'book2'
        : dest.targetMapId.startsWith('book3')
          ? 'book3'
          : 'book1';
      void this.launchBook(
        targetBook,
        dest.targetMapId,
        {
          x: dest.targetX,
          y: dest.targetY,
          facing: dest.targetFacing ?? cur.facing,
        },
        { preserveProgress: true, autosaveTransition: true },
      );
      return;
    }

    const npcAhead =
      this.worldSpawner.findNpcAt(map.mapId, tx, ty) ??
      this.worldSpawner.findNpcAt(map.mapId, cur.x, cur.y);
    if (npcAhead) {
      this.openNpcDialogue(npcAhead.npcId);
      return;
    }

    this.playSemanticSfx('step');
    this.statusLog.value = 'Nothing to interact with directly ahead.';
  }

  private readonly onReducedMotionChange = (): void => {
    const reduced = Boolean(this.reducedMotionQuery?.matches);
    this.reducedMotion.value = reduced;
    this.cameraRig.setReducedMotion(reduced);
    this.syncDomTelemetry();
  };

  private readonly syncCanvasSizing = (): void => {
    if (!this.stageEl || !this.canvasEl) return;
    const rect = this.stageEl.getBoundingClientRect();
    const stageW = Math.max(1, Math.floor(rect.width || window.innerWidth));
    const stageH = Math.max(1, Math.floor(rect.height || window.innerHeight));
    const mode = this.settings.value.viewportMode;

    if (mode === 'classic43') {
      const targetAspect = 4 / 3;
      let w = stageW;
      let h = Math.round(w / targetAspect);
      if (h > stageH) {
        h = stageH;
        w = Math.round(h * targetAspect);
      }
      this.canvasEl.style.width = `${w}px`;
      this.canvasEl.style.height = `${h}px`;
      this.sceneManager.resize(w, h, 'classic43');
    } else {
      this.canvasEl.style.width = '100%';
      this.canvasEl.style.height = '100%';
      this.sceneManager.resize(stageW, stageH, 'widescreen');
    }
  };

  private readonly tick = (now: number): void => {
    if (this.disposed) return;

    const maxDt = this.cameraRig.isTweening() ? 1 / 60 : 0.1;
    const dt = Math.min(Math.max(0, (now - this.lastFrameTime) / 1000), maxDt);
    this.lastFrameTime = now;

    if (this.screen.value === 'world') {
      this.playTimeSeconds += dt;
    }

    this.cameraRig.update(dt);
    this.chunkBuilder.update(dt);
    if (this.sceneManager.isMounted()) {
      this.billboardSystem.update(dt, this.sceneManager.getCamera());
      this.sceneManager.update(dt);
      const env = this.sceneManager.getEnvironmentState();
      this.chunkBuilder.syncEnvironment(env);
      this.billboardSystem.syncEnvironment(env);
      this.sceneManager.render();
    }

    this.syncFreelookTelemetry();
    this.rafId = requestAnimationFrame(this.tick);
  };

  private syncFreelookTelemetry(): void {
    if (!this.stageEl) return;
    const fl = this.cameraRig.getFreelookOffsets();
    const yawDeg = radToDeg(fl.yawRad).toFixed(2);
    const pitchDeg = radToDeg(fl.pitchRad).toFixed(2);
    if (this.stageEl.getAttribute('data-camera-yaw') !== yawDeg) {
      this.stageEl.setAttribute('data-camera-yaw', yawDeg);
    }
    if (this.stageEl.getAttribute('data-camera-pitch') !== pitchDeg) {
      this.stageEl.setAttribute('data-camera-pitch', pitchDeg);
    }
  }

  syncDomTelemetry(): void {
    const stage = this.stageEl;
    if (!stage) return;

    const s = this.settings.value;
    const p = this.pose.value;
    const fl = this.cameraRig.getFreelookOffsets();

    stage.setAttribute('data-testid', 'world-viewport');
    stage.setAttribute('data-viewport-mode', s.viewportMode);
    stage.setAttribute('data-crt', String(s.crtScanlines));
    stage.setAttribute('data-hud-mode', s.hudMode);
    stage.setAttribute('data-lighting-profile', this.lightingProfile.value);
    stage.setAttribute('data-book', this.activeBook.value);
    stage.setAttribute('data-map-id', this.mapId.value);
    stage.setAttribute('data-pose-x', String(p.x));
    stage.setAttribute('data-pose-y', String(p.y));
    stage.setAttribute('data-pose-facing', String(p.facing));
    stage.setAttribute('data-camera-yaw', radToDeg(fl.yawRad).toFixed(2));
    stage.setAttribute('data-camera-pitch', radToDeg(fl.pitchRad).toFixed(2));
    stage.setAttribute('data-classic-step', String(s.classicStep));
    stage.setAttribute('data-torch-lit', String(this.torchLit.value));
    stage.setAttribute('data-music-mood', this.musicMood.value);
    stage.setAttribute('data-music-track', this.musicTrack.value);
    stage.setAttribute('data-sfx-last', this.sfxLast.value);
    stage.setAttribute('data-reverb-enabled', String(this.reverbEnabled.value));
    stage.setAttribute('data-loaded-chunks', String(this.loadedChunks.value));
    stage.setAttribute('data-active-hero', String(this.party.value.activeHeroIndex));
    stage.setAttribute('data-on-rail', String(this.onRail.value));
    stage.setAttribute('data-speed-mult', this.speedMult.value.toFixed(1));
    stage.setAttribute('data-muted', String(s.muted));
    stage.setAttribute('data-head-bob', String(this.cameraRig.isHeadBobEffective()));
    stage.setAttribute('data-entity-count', String(this.entityCount.value));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }

    window.removeEventListener('resize', this.syncCanvasSizing);
    window.removeEventListener('pointerdown', this.handleFirstGesture, { capture: true });
    window.removeEventListener('keydown', this.handleFirstGesture, { capture: true });
    this.reducedMotionQuery?.removeEventListener('change', this.onReducedMotionChange);
    this.resizeObserver?.disconnect();
    this.unsubInput?.();
    this.inputController.detach();

    this.cmfPlayer?.dispose();
    this.sfxManager?.dispose();
    void this.audioContext?.close().catch(() => undefined);

    this.billboardSystem.dispose();
    this.chunkBuilder.dispose();
    this.atlasProvider?.dispose();
    this.sceneManager.dispose();
    void this.saveManager.close();
  }
}
