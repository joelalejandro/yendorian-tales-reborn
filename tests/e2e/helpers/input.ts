import type { Page } from '@playwright/test';
import { waitForAnimationFrames } from './webgl';

export const GAMEPAD_BUTTONS = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  BACK: 8,
  START: 9,
  L3: 10,
  R3: 11,
  DPAD_UP: 12,
  DPAD_DOWN: 13,
  DPAD_LEFT: 14,
  DPAD_RIGHT: 15,
} as const;

export type MoveDirection = 'forward' | 'back' | 'strafeLeft' | 'strafeRight';
export type TurnDirection = 'left' | 'right';
export type HotkeyName =
  | 'Digit1'
  | 'Digit2'
  | 'Digit3'
  | 'Digit4'
  | 'KeyI'
  | 'KeyM'
  | 'KeyJ'
  | 'Backquote'
  | 'Escape';

export type TouchControlName =
  | 'forward'
  | 'back'
  | 'strafeLeft'
  | 'strafeRight'
  | 'turnLeft'
  | 'turnRight'
  | 'interact'
  | 'map'
  | 'menu'
  | 'inspector';

const TOUCH_TESTID_MAP: Readonly<Record<TouchControlName, string>> = {
  forward: 'touch-forward',
  back: 'touch-back',
  strafeLeft: 'touch-strafe-left',
  strafeRight: 'touch-strafe-right',
  turnLeft: 'touch-turn-left',
  turnRight: 'touch-turn-right',
  interact: 'touch-interact',
  map: 'touch-map',
  menu: 'touch-menu',
  inspector: 'touch-inspector',
};

interface SyntheticGamepadButton {
  readonly pressed: boolean;
  readonly touched: boolean;
  readonly value: number;
}

interface SyntheticGamepadSnapshot {
  readonly id: string;
  readonly index: number;
  readonly connected: boolean;
  readonly timestamp: number;
  readonly mapping: 'standard';
  readonly axes: readonly number[];
  readonly buttons: readonly SyntheticGamepadButton[];
  readonly hapticActuators: readonly unknown[];
}

interface SyntheticGamepadController {
  connect(id: string): void;
  disconnect(): void;
  setButton(index: number, pressed: boolean, value: number): void;
  setLeftStick(lx: number, ly: number): void;
  setRightStick(rx: number, ry: number): void;
}

const GAMEPAD_SIM_KEY = '__ytGamepadSim';

/** Presses a cardinal movement key (`WASD` or `ArrowUp`/`ArrowDown`) and waits for camera settle. */
export async function pressStep(
  page: Page,
  direction: MoveDirection,
  opts?: { useArrows?: boolean; settleMs?: number },
): Promise<void> {
  const useArrows = opts?.useArrows ?? false;
  let key: string;
  switch (direction) {
    case 'forward':
      key = useArrows ? 'ArrowUp' : 'KeyW';
      break;
    case 'back':
      key = useArrows ? 'ArrowDown' : 'KeyS';
      break;
    case 'strafeLeft':
      key = 'KeyA';
      break;
    case 'strafeRight':
      key = 'KeyD';
      break;
  }

  await page.keyboard.press(key);
  const settleMs = opts?.settleMs ?? 240;
  if (settleMs > 0) {
    await page.waitForTimeout(settleMs);
  }
  await waitForAnimationFrames(page, 2);
}

/** Presses a 90-degree turn key (`Q`/`E` or `ArrowLeft`/`ArrowRight`) and waits for camera settle. */
export async function pressTurn(
  page: Page,
  direction: TurnDirection,
  opts?: { useArrows?: boolean; settleMs?: number },
): Promise<void> {
  const useArrows = opts?.useArrows ?? false;
  const key =
    direction === 'left'
      ? useArrows
        ? 'ArrowLeft'
        : 'KeyQ'
      : useArrows
        ? 'ArrowRight'
        : 'KeyE';

  await page.keyboard.press(key);
  const settleMs = opts?.settleMs ?? 240;
  if (settleMs > 0) {
    await page.waitForTimeout(settleMs);
  }
  await waitForAnimationFrames(page, 2);
}

/** Presses the interact hotkey (`Space` or `KeyF`). */
export async function pressInteract(
  page: Page,
  key: 'Space' | 'KeyF' = 'Space',
  settleMs = 150,
): Promise<void> {
  await page.keyboard.press(key);
  if (settleMs > 0) {
    await page.waitForTimeout(settleMs);
  }
  await waitForAnimationFrames(page, 2);
}

/** Presses a global UI/party hotkey (`1`-`4`, `I`, `M`, `J`, `` ` ``, `Escape`). */
export async function pressHotkey(
  page: Page,
  key: HotkeyName,
  settleMs = 120,
): Promise<void> {
  await page.keyboard.press(key);
  if (settleMs > 0) {
    await page.waitForTimeout(settleMs);
  }
  await waitForAnimationFrames(page, 2);
}

/**
 * Performs a real right-mouse-button hold-and-drag freelook on `#game-canvas`.
 * Invokes optional `onHeld` callback while RMB is still held at the deflected offset,
 * then releases RMB and waits for camera spring-back.
 */
export async function performRmbFreelook(
  page: Page,
  opts: {
    dx: number;
    dy: number;
    steps?: number;
    settleSpringMs?: number;
    onHeld?: () => Promise<void>;
    canvasSelector?: string;
  },
): Promise<void> {
  const canvas = page.locator(opts.canvasSelector ?? '#game-canvas');
  const box = await canvas.boundingBox();
  if (!box || box.width <= 0 || box.height <= 0) {
    throw new Error('Cannot perform RMB freelook: #game-canvas has no visible bounding box');
  }

  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  const targetX = Math.max(box.x + 2, Math.min(box.x + box.width - 2, centerX + opts.dx));
  const targetY = Math.max(box.y + 2, Math.min(box.y + box.height - 2, centerY + opts.dy));

  await page.mouse.move(centerX, centerY);
  await page.mouse.down({ button: 'right' });
  try {
    await page.mouse.move(targetX, targetY, { steps: opts.steps ?? 8 });
    await waitForAnimationFrames(page, 2);
    if (opts.onHeld) {
      await opts.onHeld();
    }
  } finally {
    await page.mouse.up({ button: 'right' });
  }

  const settleSpringMs = opts.settleSpringMs ?? 350;
  if (settleSpringMs > 0) {
    await page.waitForTimeout(settleSpringMs);
  }
  await waitForAnimationFrames(page, 2);
}

/**
 * Installs a W3C Standard Gamepad simulator (`navigator.getGamepads`) via `addInitScript`
 * so `InputController`'s `rAF` Gamepad poller receives authentic synthetic controller snapshots.
 */
export async function installSyntheticGamepad(page: Page): Promise<void> {
  await page.addInitScript((globalKey: string) => {
    const win = window as unknown as Record<string, unknown>;
    if (win[globalKey]) {
      return;
    }

    let connected = false;
    let gamepadId = 'Yendorian Virtual Controller (STANDARD GAMEPAD)';
    let timestamp = performance.now();
    const axes: [number, number, number, number] = [0, 0, 0, 0];
    const buttons: Array<{ pressed: boolean; touched: boolean; value: number }> = Array.from(
      { length: 16 },
      () => ({ pressed: false, touched: false, value: 0 }),
    );

    const buildSnapshot = (isConnected: boolean): SyntheticGamepadSnapshot => ({
      id: gamepadId,
      index: 0,
      connected: isConnected,
      timestamp,
      mapping: 'standard',
      axes: Object.freeze([...axes]),
      buttons: Object.freeze(buttons.map((b) => Object.freeze({ ...b }))),
      hapticActuators: Object.freeze([]),
    });

    const dispatchGamepadEvent = (
      type: 'gamepadconnected' | 'gamepaddisconnected',
      snapshot: SyntheticGamepadSnapshot,
    ): void => {
      const ev = new Event(type);
      Object.defineProperty(ev, 'gamepad', {
        value: snapshot,
        enumerable: true,
        configurable: true,
      });
      window.dispatchEvent(ev);
    };

    const controller: SyntheticGamepadController = {
      connect(id: string): void {
        gamepadId = id;
        connected = true;
        timestamp = performance.now();
        dispatchGamepadEvent('gamepadconnected', buildSnapshot(true));
      },
      disconnect(): void {
        if (!connected) {
          return;
        }
        connected = false;
        timestamp = performance.now();
        dispatchGamepadEvent('gamepaddisconnected', buildSnapshot(false));
      },
      setButton(index: number, pressed: boolean, value: number): void {
        if (index < 0 || index >= buttons.length) {
          return;
        }
        buttons[index] = {
          pressed,
          touched: pressed || value > 0,
          value,
        };
        timestamp = performance.now();
      },
      setLeftStick(lx: number, ly: number): void {
        axes[0] = Math.max(-1, Math.min(1, lx));
        axes[1] = Math.max(-1, Math.min(1, ly));
        timestamp = performance.now();
      },
      setRightStick(rx: number, ry: number): void {
        axes[2] = Math.max(-1, Math.min(1, rx));
        axes[3] = Math.max(-1, Math.min(1, ry));
        timestamp = performance.now();
      },
    };

    Object.defineProperty(window, globalKey, {
      value: controller,
      enumerable: false,
      configurable: true,
      writable: false,
    });

    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      writable: true,
      value(): Array<SyntheticGamepadSnapshot | null> {
        return [connected ? buildSnapshot(true) : null, null, null, null];
      },
    });
  }, GAMEPAD_SIM_KEY);
}

/** Connects the synthetic standard gamepad and dispatches `gamepadconnected`. */
export async function connectSyntheticGamepad(
  page: Page,
  id = 'Yendorian Virtual Controller (STANDARD GAMEPAD)',
): Promise<void> {
  await page.evaluate(
    ({ key, padId }: { key: string; padId: string }) => {
      const win = window as unknown as Record<string, unknown>;
      const sim = win[key] as SyntheticGamepadController | undefined;
      if (!sim) {
        throw new Error('Synthetic gamepad not installed: call installSyntheticGamepad(page) first');
      }
      sim.connect(padId);
    },
    { key: GAMEPAD_SIM_KEY, padId: id },
  );
  await waitForAnimationFrames(page, 2);
}

/** Disconnects the synthetic standard gamepad and dispatches `gamepaddisconnected`. */
export async function disconnectSyntheticGamepad(page: Page): Promise<void> {
  await page.evaluate((key: string) => {
    const win = window as unknown as Record<string, unknown>;
    const sim = win[key] as SyntheticGamepadController | undefined;
    if (sim) {
      sim.disconnect();
    }
  }, GAMEPAD_SIM_KEY);
  await waitForAnimationFrames(page, 2);
}

/** Presses and releases a button on the synthetic gamepad across `rAF` polls. */
export async function pressGamepadButton(
  page: Page,
  buttonIndex: number,
  opts?: { holdMs?: number; settleMs?: number },
): Promise<void> {
  await page.evaluate(
    ({ key, idx }: { key: string; idx: number }) => {
      const win = window as unknown as Record<string, unknown>;
      const sim = win[key] as SyntheticGamepadController | undefined;
      if (!sim) {
        throw new Error('Synthetic gamepad not installed: call installSyntheticGamepad(page) first');
      }
      sim.setButton(idx, true, 1);
    },
    { key: GAMEPAD_SIM_KEY, idx: buttonIndex },
  );

  await page.waitForTimeout(opts?.holdMs ?? 80);

  await page.evaluate(
    ({ key, idx }: { key: string; idx: number }) => {
      const win = window as unknown as Record<string, unknown>;
      const sim = win[key] as SyntheticGamepadController | undefined;
      if (sim) {
        sim.setButton(idx, false, 0);
      }
    },
    { key: GAMEPAD_SIM_KEY, idx: buttonIndex },
  );

  const settleMs = opts?.settleMs ?? 240;
  if (settleMs > 0) {
    await page.waitForTimeout(settleMs);
  }
  await waitForAnimationFrames(page, 2);
}

/** Sets right-stick axes (`axes[2]`, `axes[3]`) on the synthetic gamepad (freelook). */
export async function setGamepadRightStick(
  page: Page,
  rx: number,
  ry: number,
  settleMs = 180,
): Promise<void> {
  await page.evaluate(
    ({ key, x, y }: { key: string; x: number; y: number }) => {
      const win = window as unknown as Record<string, unknown>;
      const sim = win[key] as SyntheticGamepadController | undefined;
      if (!sim) {
        throw new Error('Synthetic gamepad not installed: call installSyntheticGamepad(page) first');
      }
      sim.setRightStick(x, y);
    },
    { key: GAMEPAD_SIM_KEY, x: rx, y: ry },
  );

  if (settleMs > 0) {
    await page.waitForTimeout(settleMs);
  }
  await waitForAnimationFrames(page, 2);
}

/** Sets left-stick axes (`axes[0]`, `axes[1]`) on the synthetic gamepad (movement/turn). */
export async function setGamepadLeftStick(
  page: Page,
  lx: number,
  ly: number,
  settleMs = 180,
): Promise<void> {
  await page.evaluate(
    ({ key, x, y }: { key: string; x: number; y: number }) => {
      const win = window as unknown as Record<string, unknown>;
      const sim = win[key] as SyntheticGamepadController | undefined;
      if (!sim) {
        throw new Error('Synthetic gamepad not installed: call installSyntheticGamepad(page) first');
      }
      sim.setLeftStick(x, y);
    },
    { key: GAMEPAD_SIM_KEY, x: lx, y: ly },
  );

  if (settleMs > 0) {
    await page.waitForTimeout(settleMs);
  }
  await waitForAnimationFrames(page, 2);
}

/** Taps a `TouchGamepad` control using canonical `TEST_INFRA.md` §3.7 `data-testid`s. */
export async function tapTouchControl(
  page: Page,
  control: TouchControlName,
  settleMs = 240,
): Promise<void> {
  const testId = TOUCH_TESTID_MAP[control];
  await page.getByTestId(testId).tap();
  if (settleMs > 0) {
    await page.waitForTimeout(settleMs);
  }
  await waitForAnimationFrames(page, 2);
}

/** Holds a directional `TouchGamepad` control via pointer/touch events for `holdMs`. */
export async function holdTouchControl(
  page: Page,
  control: Exclude<TouchControlName, 'interact' | 'map' | 'menu' | 'inspector'>,
  holdMs: number,
  settleMs = 180,
): Promise<void> {
  const testId = TOUCH_TESTID_MAP[control];
  const button = page.getByTestId(testId);
  await button.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, button: 0 });
  await page.waitForTimeout(holdMs);
  await button.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true, button: 0 });
  if (settleMs > 0) {
    await page.waitForTimeout(settleMs);
  }
  await waitForAnimationFrames(page, 2);
}
