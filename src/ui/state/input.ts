import type { InputAction } from '../../engine/types';

export type InputActionHandler = (action: InputAction) => void;

const GAMEPAD_STICK_DEADZONE = 0.45;
const GAMEPAD_RIGHT_STICK_DEADZONE = 0.2;
const GAMEPAD_REPEAT_INITIAL_MS = 280;
const GAMEPAD_REPEAT_INTERVAL_MS = 180;

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (el instanceof HTMLElement && el.isContentEditable) {
    return true;
  }
  return false;
}

function hasOpenModalDialog(): boolean {
  return typeof document !== 'undefined' && document.querySelector('dialog[open]') !== null;
}

export class InputController {
  private readonly handlers = new Set<InputActionHandler>();
  private canvas: HTMLCanvasElement | null = null;
  private attached = false;
  private rmbActive = false;
  private lastMouseX = 0;
  private lastMouseY = 0;

  // Gamepad polling state
  private rafId = 0;
  private pollTimerId: number | null = null;
  private lastPollTime = 0;
  private prevGamepadButtons = new Map<number, boolean>();
  private holdTimers = new Map<string, number>();
  private gamepadFreelookActive = false;

  subscribe(handler: InputActionHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  dispatch(action: InputAction): void {
    for (const handler of this.handlers) {
      handler(action);
    }
  }

  attach(canvas: HTMLCanvasElement | null): void {
    if (this.attached) {
      this.detach();
    }
    this.canvas = canvas;
    this.attached = true;

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('gamepadconnected', this.onGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.onGamepadDisconnected);

    if (this.canvas) {
      this.canvas.addEventListener('contextmenu', this.onCanvasContextMenu);
      this.canvas.addEventListener('mousedown', this.onCanvasMouseDown);
      this.canvas.addEventListener('click', this.onCanvasClick);
    }

    this.lastPollTime = performance.now();
    this.rafId = requestAnimationFrame(this.pollGamepadsRaf);
    this.pollTimerId = window.setInterval(() => {
      this.pollGamepadsTick(performance.now());
    }, 25);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;

    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('gamepadconnected', this.onGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this.onGamepadDisconnected);

    if (this.canvas) {
      this.canvas.removeEventListener('contextmenu', this.onCanvasContextMenu);
      this.canvas.removeEventListener('mousedown', this.onCanvasMouseDown);
      this.canvas.removeEventListener('click', this.onCanvasClick);
    }

    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.pollTimerId !== null) {
      window.clearInterval(this.pollTimerId);
      this.pollTimerId = null;
    }

    this.rmbActive = false;
    this.gamepadFreelookActive = false;
    this.prevGamepadButtons.clear();
    this.holdTimers.clear();
    this.canvas = null;
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.altKey || event.metaKey) {
      return;
    }

    const code = event.code;

    // Escape always passes through as cancel (native <dialog> also handles its own Escape)
    if (code === 'Escape') {
      this.dispatch({ type: 'cancel', source: 'keyboard' });
      return;
    }

    // Suppress all gameplay/panel hotkeys when typing in inputs or when a modal <dialog> is open
    if (isEditableElement(document.activeElement) || hasOpenModalDialog()) {
      return;
    }

    const repeat = event.repeat;

    switch (code) {
      case 'KeyW':
      case 'ArrowUp':
        event.preventDefault();
        this.dispatch({ type: 'moveForward', source: 'keyboard', repeat });
        break;
      case 'KeyS':
      case 'ArrowDown':
        event.preventDefault();
        this.dispatch({ type: 'moveBack', source: 'keyboard', repeat });
        break;
      case 'KeyA':
        event.preventDefault();
        this.dispatch({ type: 'strafeLeft', source: 'keyboard', repeat });
        break;
      case 'KeyD':
        event.preventDefault();
        this.dispatch({ type: 'strafeRight', source: 'keyboard', repeat });
        break;
      case 'KeyQ':
      case 'ArrowLeft':
        event.preventDefault();
        this.dispatch({ type: 'turnLeft', source: 'keyboard', repeat });
        break;
      case 'KeyE':
      case 'ArrowRight':
        event.preventDefault();
        this.dispatch({ type: 'turnRight', source: 'keyboard', repeat });
        break;
      case 'Space':
      case 'KeyF':
        if (!repeat) {
          event.preventDefault();
          this.dispatch({ type: 'interact', source: 'keyboard' });
        }
        break;
      case 'Digit1':
        if (!repeat) this.dispatch({ type: 'selectHero', source: 'keyboard', heroIndex: 0 });
        break;
      case 'Digit2':
        if (!repeat) this.dispatch({ type: 'selectHero', source: 'keyboard', heroIndex: 1 });
        break;
      case 'Digit3':
        if (!repeat) this.dispatch({ type: 'selectHero', source: 'keyboard', heroIndex: 2 });
        break;
      case 'Digit4':
        if (!repeat) this.dispatch({ type: 'selectHero', source: 'keyboard', heroIndex: 3 });
        break;
      case 'KeyI':
        if (!repeat) this.dispatch({ type: 'toggleInventory', source: 'keyboard' });
        break;
      case 'KeyM':
        if (!repeat) this.dispatch({ type: 'toggleMap', source: 'keyboard' });
        break;
      case 'KeyJ':
        if (!repeat) this.dispatch({ type: 'toggleJournal', source: 'keyboard' });
        break;
      case 'Backquote':
        if (!repeat) {
          event.preventDefault();
          this.dispatch({ type: 'toggleInspector', source: 'keyboard' });
        }
        break;
      default:
        break;
    }
  };

  private readonly onCanvasContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private readonly onCanvasMouseDown = (event: MouseEvent): void => {
    if (event.button === 2) {
      event.preventDefault();
      this.rmbActive = true;
      this.lastMouseX = event.clientX;
      this.lastMouseY = event.clientY;
      this.dispatch({ type: 'freelookStart', source: 'mouse' });
    }
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (!this.rmbActive) return;
    const deltaX = event.clientX - this.lastMouseX;
    const deltaY = event.clientY - this.lastMouseY;
    this.lastMouseX = event.clientX;
    this.lastMouseY = event.clientY;
    if (deltaX !== 0 || deltaY !== 0) {
      this.dispatch({ type: 'freelookMove', source: 'mouse', deltaX, deltaY });
    }
  };

  private readonly onMouseUp = (event: MouseEvent): void => {
    if (event.button === 2 && this.rmbActive) {
      this.rmbActive = false;
      this.dispatch({ type: 'freelookEnd', source: 'mouse' });
    }
  };

  private readonly onWindowBlur = (): void => {
    if (this.rmbActive) {
      this.rmbActive = false;
      this.dispatch({ type: 'freelookEnd', source: 'mouse' });
    }
    if (this.gamepadFreelookActive) {
      this.gamepadFreelookActive = false;
      this.dispatch({ type: 'freelookEnd', source: 'gamepad' });
    }
  };

  private readonly onCanvasClick = (event: MouseEvent): void => {
    if (event.button !== 0 || this.rmbActive || hasOpenModalDialog()) {
      return;
    }
    this.dispatch({ type: 'interact', source: 'mouse' });
  };

  private readonly onGamepadConnected = (): void => {
    // Polling loop is already active; reset stale edge states
    this.prevGamepadButtons.clear();
    this.holdTimers.clear();
  };

  private readonly onGamepadDisconnected = (): void => {
    this.prevGamepadButtons.clear();
    this.holdTimers.clear();
    if (this.gamepadFreelookActive) {
      this.gamepadFreelookActive = false;
      this.dispatch({ type: 'freelookEnd', source: 'gamepad' });
    }
  };

  private readonly pollGamepadsRaf = (now: number): void => {
    if (!this.attached) return;
    this.pollGamepadsTick(now);
    this.rafId = requestAnimationFrame(this.pollGamepadsRaf);
  };

  private pollGamepadsTick(now: number): void {
    if (!this.attached) return;

    const dtMs = Math.min(Math.max(0, now - this.lastPollTime), 100);
    this.lastPollTime = now;

    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads();
      const pad = pads ? Array.from(pads).find((p): p is Gamepad => p !== null && p.connected) : undefined;

      if (pad && !hasOpenModalDialog() && !isEditableElement(document.activeElement)) {
        const isPressed = (idx: number): boolean => {
          const btn = pad.buttons[idx];
          return Boolean(btn && (btn.pressed || btn.value > 0.5));
        };

        const checkEdge = (idx: number, onPress: () => void): void => {
          const cur = isPressed(idx);
          const prev = this.prevGamepadButtons.get(idx) ?? false;
          this.prevGamepadButtons.set(idx, cur);
          if (cur && !prev) {
            onPress();
          }
        };

        const checkRepeatable = (key: string, active: boolean, onFire: (repeat: boolean) => void): void => {
          if (!active) {
            this.holdTimers.delete(key);
            return;
          }
          const prevTime = this.holdTimers.get(key);
          if (prevTime === undefined) {
            this.holdTimers.set(key, 0);
            onFire(false);
          } else {
            const nextTime = prevTime + dtMs;
            if (nextTime >= GAMEPAD_REPEAT_INITIAL_MS) {
              this.holdTimers.set(key, GAMEPAD_REPEAT_INITIAL_MS - GAMEPAD_REPEAT_INTERVAL_MS);
              onFire(true);
            } else {
              this.holdTimers.set(key, nextTime);
            }
          }
        };

        const lx = pad.axes[0] ?? 0;
        const ly = pad.axes[1] ?? 0;
        const rx = pad.axes[2] ?? 0;
        const ry = pad.axes[3] ?? 0;

        checkRepeatable('fwd', isPressed(12) || ly < -GAMEPAD_STICK_DEADZONE, (repeat) =>
          this.dispatch({ type: 'moveForward', source: 'gamepad', repeat }),
        );
        checkRepeatable('back', isPressed(13) || ly > GAMEPAD_STICK_DEADZONE, (repeat) =>
          this.dispatch({ type: 'moveBack', source: 'gamepad', repeat }),
        );
        checkRepeatable('turnL', isPressed(14) || isPressed(4) || lx < -GAMEPAD_STICK_DEADZONE, (repeat) =>
          this.dispatch({ type: 'turnLeft', source: 'gamepad', repeat }),
        );
        checkRepeatable('turnR', isPressed(15) || isPressed(5) || lx > GAMEPAD_STICK_DEADZONE, (repeat) =>
          this.dispatch({ type: 'turnRight', source: 'gamepad', repeat }),
        );

        checkEdge(0, () => this.dispatch({ type: 'interact', source: 'gamepad' }));
        checkEdge(1, () => this.dispatch({ type: 'cancel', source: 'gamepad' }));
        checkEdge(2, () => this.dispatch({ type: 'toggleInventory', source: 'gamepad' }));
        checkEdge(3, () => this.dispatch({ type: 'toggleMap', source: 'gamepad' }));
        checkEdge(9, () => this.dispatch({ type: 'toggleInspector', source: 'gamepad' }));

        // Right-stick freelook
        const rightMag = Math.hypot(rx, ry);
        if (rightMag > GAMEPAD_RIGHT_STICK_DEADZONE) {
          if (!this.gamepadFreelookActive) {
            this.gamepadFreelookActive = true;
            this.dispatch({ type: 'freelookStart', source: 'gamepad' });
          }
          const dtSec = Math.max(dtMs / 1000, 1 / 60);
          this.dispatch({
            type: 'freelookMove',
            source: 'gamepad',
            deltaX: rx * 320 * dtSec,
            deltaY: ry * 220 * dtSec,
          });
        } else if (this.gamepadFreelookActive) {
          this.gamepadFreelookActive = false;
          this.dispatch({ type: 'freelookEnd', source: 'gamepad' });
        }
      } else if (!pad && this.gamepadFreelookActive) {
        this.gamepadFreelookActive = false;
        this.dispatch({ type: 'freelookEnd', source: 'gamepad' });
      }
    }
  }
}
