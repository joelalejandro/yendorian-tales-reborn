import { expect, type Page } from '@playwright/test';

export type GainEventMethod =
  | 'value'
  | 'setValueAtTime'
  | 'linearRamp'
  | 'exponentialRamp'
  | 'setTargetAtTime';

export interface AudioGainEvent {
  readonly nodeId: number;
  readonly method: GainEventMethod;
  readonly value: number;
  readonly timestamp: number;
}

export interface AudioWorkletRecord {
  readonly id: number;
  readonly name: string;
  readonly connected: boolean;
  readonly disconnected: boolean;
  readonly messageCount: number;
  readonly createdAt: number;
}

export interface AudioWorkletMessageEvent {
  readonly nodeId: number;
  readonly timestamp: number;
}

export interface AudioConvolverRecord {
  readonly id: number;
  readonly hasBuffer: boolean;
  readonly bufferLength: number;
  readonly connected: boolean;
  readonly disconnected: boolean;
}

export interface AudioBufferSourceRecord {
  readonly id: number;
  readonly durationSec: number;
  readonly started: boolean;
  readonly stopped: boolean;
  readonly timestamp: number;
}

export interface AudioTelemetrySnapshot {
  readonly contextCount: number;
  readonly contextStates: string[];
  readonly workletModules: string[];
  readonly workletNodes: AudioWorkletRecord[];
  readonly workletMessages: AudioWorkletMessageEvent[];
  readonly convolverNodes: AudioConvolverRecord[];
  readonly bufferSources: AudioBufferSourceRecord[];
  readonly gainEvents: AudioGainEvent[];
  readonly errors: string[];
}

interface InternalProbeStore {
  readonly contexts: AudioContext[];
  readonly workletModules: string[];
  readonly workletNodes: Array<{
    id: number;
    name: string;
    connected: boolean;
    disconnected: boolean;
    messageCount: number;
    createdAt: number;
  }>;
  readonly workletMessages: AudioWorkletMessageEvent[];
  readonly convolverNodes: Array<{
    id: number;
    hasBuffer: boolean;
    bufferLength: number;
    connected: boolean;
    disconnected: boolean;
  }>;
  readonly bufferSources: Array<{
    id: number;
    durationSec: number;
    started: boolean;
    stopped: boolean;
    timestamp: number;
  }>;
  readonly gainEvents: AudioGainEvent[];
  readonly errors: string[];
}

const PROBE_GLOBAL_KEY = '__ytAudioProbe';

/**
 * Installs an opaque-box WebAudio platform spy via `page.addInitScript`.
 * Observes `AudioContext`, `AudioWorkletNode`, `ConvolverNode`, `AudioBufferSourceNode`,
 * and `GainNode` / `AudioParam` calls purely at the browser Web API boundary.
 */
export async function installWebAudioSpy(page: Page): Promise<void> {
  await page.addInitScript((globalKey: string) => {
    const win = window as unknown as Record<string, unknown>;
    if (win[globalKey]) {
      return;
    }

    const store: InternalProbeStore = {
      contexts: [],
      workletModules: [],
      workletNodes: [],
      workletMessages: [],
      convolverNodes: [],
      bufferSources: [],
      gainEvents: [],
      errors: [],
    };

    Object.defineProperty(window, globalKey, {
      value: store,
      enumerable: false,
      configurable: true,
      writable: false,
    });

    let nextNodeId = 1;
    const instrumentedNodes = new WeakSet<object>();

    const recordGainEvent = (nodeId: number, method: GainEventMethod, rawValue: number): void => {
      const value = Number.isFinite(rawValue) ? rawValue : 0;
      store.gainEvents.push({
        nodeId,
        method,
        value,
        timestamp: performance.now(),
      });
    };

    const instrumentGainNode = (node: GainNode): GainNode => {
      if (instrumentedNodes.has(node)) {
        return node;
      }
      instrumentedNodes.add(node);
      const nodeId = nextNodeId++;
      const gainParam = node.gain;

      const origSetValueAtTime = gainParam.setValueAtTime.bind(gainParam);
      gainParam.setValueAtTime = (value: number, startTime: number): AudioParam => {
        recordGainEvent(nodeId, 'setValueAtTime', value);
        return origSetValueAtTime(value, startTime);
      };

      const origLinearRamp = gainParam.linearRampToValueAtTime.bind(gainParam);
      gainParam.linearRampToValueAtTime = (value: number, endTime: number): AudioParam => {
        recordGainEvent(nodeId, 'linearRamp', value);
        return origLinearRamp(value, endTime);
      };

      const origExpRamp = gainParam.exponentialRampToValueAtTime.bind(gainParam);
      gainParam.exponentialRampToValueAtTime = (value: number, endTime: number): AudioParam => {
        recordGainEvent(nodeId, 'exponentialRamp', value);
        return origExpRamp(value, endTime);
      };

      const origSetTarget = gainParam.setTargetAtTime.bind(gainParam);
      gainParam.setTargetAtTime = (
        target: number,
        startTime: number,
        timeConstant: number,
      ): AudioParam => {
        recordGainEvent(nodeId, 'setTargetAtTime', target);
        return origSetTarget(target, startTime, timeConstant);
      };

      const valueDesc = Object.getOwnPropertyDescriptor(AudioParam.prototype, 'value');
      if (valueDesc && valueDesc.get && valueDesc.set) {
        const origGet = valueDesc.get;
        const origSet = valueDesc.set;
        try {
          Object.defineProperty(gainParam, 'value', {
            configurable: true,
            enumerable: true,
            get(): number {
              return Number(origGet.call(gainParam));
            },
            set(nextVal: number): void {
              recordGainEvent(nodeId, 'value', nextVal);
              origSet.call(gainParam, nextVal);
            },
          });
        } catch {
          // Ignore if browser locks AudioParam instance property
        }
      }

      return node;
    };

    const instrumentConvolverNode = (node: ConvolverNode): ConvolverNode => {
      if (instrumentedNodes.has(node)) {
        return node;
      }
      instrumentedNodes.add(node);

      const initialBuffer = node.buffer;
      const rec = {
        id: nextNodeId++,
        hasBuffer: initialBuffer !== null && initialBuffer.length > 0,
        bufferLength: initialBuffer ? initialBuffer.length : 0,
        connected: false,
        disconnected: false,
      };
      store.convolverNodes.push(rec);

      const bufDesc = Object.getOwnPropertyDescriptor(ConvolverNode.prototype, 'buffer');
      if (bufDesc && bufDesc.get && bufDesc.set) {
        const origGet = bufDesc.get;
        const origSet = bufDesc.set;
        try {
          Object.defineProperty(node, 'buffer', {
            configurable: true,
            enumerable: true,
            get(): AudioBuffer | null {
              return (origGet.call(node) as AudioBuffer | null) ?? null;
            },
            set(buf: AudioBuffer | null): void {
              rec.hasBuffer = buf !== null && buf.length > 0;
              rec.bufferLength = buf ? buf.length : 0;
              origSet.call(node, buf);
            },
          });
        } catch {
          // Fallback: snapshot reads node.buffer directly if setter cannot be wrapped
        }
      }

      const origConnect = node.connect.bind(node) as (...args: unknown[]) => unknown;
      (node as unknown as { connect: (...args: unknown[]) => unknown }).connect = (
        ...args: unknown[]
      ): unknown => {
        const liveBuf = node.buffer;
        if (liveBuf && liveBuf.length > 0) {
          rec.hasBuffer = true;
          rec.bufferLength = liveBuf.length;
        }
        rec.connected = true;
        rec.disconnected = false;
        return origConnect(...args);
      };

      const origDisconnect = node.disconnect.bind(node) as (...args: unknown[]) => unknown;
      (node as unknown as { disconnect: (...args: unknown[]) => unknown }).disconnect = (
        ...args: unknown[]
      ): unknown => {
        rec.disconnected = true;
        rec.connected = false;
        return origDisconnect(...args);
      };

      return node;
    };

    const instrumentBufferSourceNode = (node: AudioBufferSourceNode): AudioBufferSourceNode => {
      if (instrumentedNodes.has(node)) {
        return node;
      }
      instrumentedNodes.add(node);

      const rec = {
        id: nextNodeId++,
        durationSec: node.buffer ? node.buffer.duration : 0,
        started: false,
        stopped: false,
        timestamp: performance.now(),
      };
      store.bufferSources.push(rec);

      const origStart = node.start.bind(node);
      node.start = (when?: number, offset?: number, duration?: number): void => {
        rec.started = true;
        rec.timestamp = performance.now();
        rec.durationSec = node.buffer ? node.buffer.duration : rec.durationSec;
        origStart(when, offset, duration);
      };

      const origStop = node.stop.bind(node);
      node.stop = (when?: number): void => {
        rec.stopped = true;
        origStop(when);
      };

      return node;
    };

    const instrumentWorkletNode = (node: AudioWorkletNode, name: string): AudioWorkletNode => {
      if (instrumentedNodes.has(node)) {
        return node;
      }
      instrumentedNodes.add(node);

      const rec = {
        id: nextNodeId++,
        name,
        connected: false,
        disconnected: false,
        messageCount: 0,
        createdAt: performance.now(),
      };
      store.workletNodes.push(rec);

      const origConnect = node.connect.bind(node) as (...args: unknown[]) => unknown;
      (node as unknown as { connect: (...args: unknown[]) => unknown }).connect = (
        ...args: unknown[]
      ): unknown => {
        rec.connected = true;
        rec.disconnected = false;
        return origConnect(...args);
      };

      const origDisconnect = node.disconnect.bind(node) as (...args: unknown[]) => unknown;
      (node as unknown as { disconnect: (...args: unknown[]) => unknown }).disconnect = (
        ...args: unknown[]
      ): unknown => {
        rec.disconnected = true;
        rec.connected = false;
        return origDisconnect(...args);
      };

      if (node.port && typeof node.port.postMessage === 'function') {
        const origPostMessage = node.port.postMessage.bind(node.port) as (
          message: unknown,
          transfer?: Transferable[],
        ) => void;
        (
          node.port as unknown as {
            postMessage: (message: unknown, transfer?: Transferable[]) => void;
          }
        ).postMessage = (message: unknown, transfer?: Transferable[]): void => {
          rec.messageCount += 1;
          store.workletMessages.push({
            nodeId: rec.id,
            timestamp: performance.now(),
          });
          if (transfer !== undefined) {
            origPostMessage(message, transfer);
          } else {
            origPostMessage(message);
          }
        };
      }

      return node;
    };

    const instrumentContext = (ctx: AudioContext): AudioContext => {
      if (instrumentedNodes.has(ctx)) {
        return ctx;
      }
      instrumentedNodes.add(ctx);
      store.contexts.push(ctx);

      if (ctx.audioWorklet && typeof ctx.audioWorklet.addModule === 'function') {
        const origAddModule = ctx.audioWorklet.addModule.bind(ctx.audioWorklet);
        ctx.audioWorklet.addModule = async (
          moduleURL: string | URL,
          options?: WorkletOptions,
        ): Promise<void> => {
          const urlStr = String(moduleURL);
          store.workletModules.push(urlStr);
          try {
            await origAddModule(moduleURL, options);
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            store.errors.push(`audioWorklet.addModule(${urlStr}): ${msg}`);
            throw err;
          }
        };
      }

      const origCreateGain = ctx.createGain.bind(ctx);
      ctx.createGain = (): GainNode => instrumentGainNode(origCreateGain());

      const origCreateConvolver = ctx.createConvolver.bind(ctx);
      ctx.createConvolver = (): ConvolverNode => instrumentConvolverNode(origCreateConvolver());

      const origCreateBufferSource = ctx.createBufferSource.bind(ctx);
      ctx.createBufferSource = (): AudioBufferSourceNode =>
        instrumentBufferSourceNode(origCreateBufferSource());

      return ctx;
    };

    const wrapAudioContextCtor = (key: 'AudioContext' | 'webkitAudioContext'): void => {
      const OrigCtor = win[key];
      if (typeof OrigCtor !== 'function') {
        return;
      }
      const ProxyCtor = new Proxy(OrigCtor as new (...args: unknown[]) => AudioContext, {
        construct(target, args): AudioContext {
          const ctx = Reflect.construct(target, args, target) as AudioContext;
          return instrumentContext(ctx);
        },
      });
      win[key] = ProxyCtor;
    };

    wrapAudioContextCtor('AudioContext');
    wrapAudioContextCtor('webkitAudioContext');

    const OrigWorkletCtor = win['AudioWorkletNode'];
    if (typeof OrigWorkletCtor === 'function') {
      win['AudioWorkletNode'] = new Proxy(
        OrigWorkletCtor as new (...args: unknown[]) => AudioWorkletNode,
        {
          construct(target, args): AudioWorkletNode {
            const node = Reflect.construct(target, args, target) as AudioWorkletNode;
            const name = typeof args[1] === 'string' ? args[1] : 'unknown';
            return instrumentWorkletNode(node, name);
          },
        },
      );
    }

    const OrigGainCtor = win['GainNode'];
    if (typeof OrigGainCtor === 'function') {
      win['GainNode'] = new Proxy(OrigGainCtor as new (...args: unknown[]) => GainNode, {
        construct(target, args): GainNode {
          const node = Reflect.construct(target, args, target) as GainNode;
          return instrumentGainNode(node);
        },
      });
    }

    const OrigConvolverCtor = win['ConvolverNode'];
    if (typeof OrigConvolverCtor === 'function') {
      win['ConvolverNode'] = new Proxy(
        OrigConvolverCtor as new (...args: unknown[]) => ConvolverNode,
        {
          construct(target, args): ConvolverNode {
            const node = Reflect.construct(target, args, target) as ConvolverNode;
            return instrumentConvolverNode(node);
          },
        },
      );
    }

    const OrigBufferSourceCtor = win['AudioBufferSourceNode'];
    if (typeof OrigBufferSourceCtor === 'function') {
      win['AudioBufferSourceNode'] = new Proxy(
        OrigBufferSourceCtor as new (...args: unknown[]) => AudioBufferSourceNode,
        {
          construct(target, args): AudioBufferSourceNode {
            const node = Reflect.construct(target, args, target) as AudioBufferSourceNode;
            return instrumentBufferSourceNode(node);
          },
        },
      );
    }
  }, PROBE_GLOBAL_KEY);
}

/** Reads an immutable snapshot of all observed WebAudio platform telemetry. */
export async function getAudioTelemetry(page: Page): Promise<AudioTelemetrySnapshot> {
  return page.evaluate((globalKey: string): AudioTelemetrySnapshot => {
    const win = window as unknown as Record<string, unknown>;
    const store = win[globalKey] as InternalProbeStore | undefined;
    if (!store) {
      return {
        contextCount: 0,
        contextStates: [],
        workletModules: [],
        workletNodes: [],
        workletMessages: [],
        convolverNodes: [],
        bufferSources: [],
        gainEvents: [],
        errors: ['WebAudio spy was not installed before navigation'],
      };
    }

    return {
      contextCount: store.contexts.length,
      contextStates: store.contexts.map((ctx) => ctx.state),
      workletModules: [...store.workletModules],
      workletNodes: store.workletNodes.map((n) => ({ ...n })),
      workletMessages: store.workletMessages.map((m) => ({ ...m })),
      convolverNodes: store.convolverNodes.map((c) => ({ ...c })),
      bufferSources: store.bufferSources.map((b) => ({ ...b })),
      gainEvents: store.gainEvents.map((g) => ({ ...g })),
      errors: [...store.errors],
    };
  }, PROBE_GLOBAL_KEY);
}

/** Captures a high-resolution browser timestamp (`performance.now()`) for delta assertions. */
export async function markAudioCheckpoint(page: Page): Promise<number> {
  return page.evaluate(() => performance.now());
}

/** Asserts that WebAudio initialized cleanly with zero recorded errors. */
export async function assertAudioHealthy(page: Page): Promise<AudioTelemetrySnapshot> {
  const telemetry = await getAudioTelemetry(page);
  expect(
    telemetry.errors,
    `Expected zero WebAudio errors, got: ${telemetry.errors.join('; ')}`,
  ).toEqual([]);
  expect(
    telemetry.contextCount,
    'Expected at least one AudioContext to be initialized',
  ).toBeGreaterThanOrEqual(1);
  return telemetry;
}

/** Asserts that the OPL2 AudioWorklet synth module loaded, connected, and received commands. */
export async function assertOpl2SynthActive(page: Page): Promise<AudioTelemetrySnapshot> {
  let latest = await getAudioTelemetry(page);

  await expect
    .poll(
      async () => {
        latest = await getAudioTelemetry(page);
        const activeNodes = latest.workletNodes.filter((n) => n.connected && !n.disconnected);
        const totalMessages = latest.workletNodes.reduce((sum, n) => sum + n.messageCount, 0);
        return (
          latest.errors.length === 0 &&
          latest.workletModules.length >= 1 &&
          activeNodes.length >= 1 &&
          totalMessages >= 1
        );
      },
      {
        timeout: 8_000,
        message: 'Expected active connected OPL2 AudioWorkletNode with posted synth messages',
      },
    )
    .toBe(true);

  expect(latest.errors).toEqual([]);
  return latest;
}

/**
 * Asserts that an OPL2 mood crossfade or track switch occurred after `sinceMs`
 * (observed via gain ramps/updates, new worklet messages, or new worklet nodes).
 */
export async function assertCrossfadeOrTrackSwitch(
  page: Page,
  sinceMs: number,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const telemetry = await getAudioTelemetry(page);
        if (telemetry.errors.length > 0) {
          return false;
        }
        const recentGain = telemetry.gainEvents.some((ev) => ev.timestamp >= sinceMs);
        const recentMsg = telemetry.workletMessages.some((m) => m.timestamp >= sinceMs);
        const recentNode = telemetry.workletNodes.some((n) => n.createdAt >= sinceMs);
        return recentGain || recentMsg || recentNode;
      },
      {
        timeout: 6_000,
        message: `Expected WebAudio crossfade or OPL2 track switch after ${sinceMs.toFixed(1)}ms`,
      },
    )
    .toBe(true);
}

/** Asserts that a procedural dungeon cave reverb `ConvolverNode` has a non-empty IR and is connected. */
export async function assertCaveReverbEngaged(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const telemetry = await getAudioTelemetry(page);
        return telemetry.convolverNodes.some(
          (c) => c.hasBuffer && c.bufferLength > 0 && c.connected && !c.disconnected,
        );
      },
      {
        timeout: 6_000,
        message: 'Expected connected ConvolverNode with non-empty procedural IR buffer',
      },
    )
    .toBe(true);
}

/** Asserts that at least `minCount` `.VOC`→`.WAV` `AudioBufferSourceNode`s started after `sinceMs`. */
export async function assertSfxTriggered(
  page: Page,
  sinceMs: number,
  minCount = 1,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const telemetry = await getAudioTelemetry(page);
        const started = telemetry.bufferSources.filter(
          (src) => src.started && src.timestamp >= sinceMs && src.durationSec > 0,
        );
        return started.length;
      },
      {
        timeout: 6_000,
        message: `Expected at least ${minCount} AudioBufferSourceNode SFX start(s) after ${sinceMs.toFixed(1)}ms`,
      },
    )
    .toBeGreaterThanOrEqual(minCount);
}

/** Asserts that a GainNode reached `targetValue` within `tolerance` at or after `sinceMs`. */
export async function assertGainReached(
  page: Page,
  targetValue: number,
  sinceMs = 0,
  tolerance = 0.08,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const telemetry = await getAudioTelemetry(page);
        return telemetry.gainEvents.some(
          (ev) => ev.timestamp >= sinceMs && Math.abs(ev.value - targetValue) <= tolerance,
        );
      },
      {
        timeout: 6_000,
        message: `Expected GainNode value within ±${tolerance} of ${targetValue} after ${sinceMs.toFixed(1)}ms`,
      },
    )
    .toBe(true);
}
