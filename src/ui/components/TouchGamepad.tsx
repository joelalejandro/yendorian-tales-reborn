import { useEffect, useRef, useState } from 'preact/hooks';
import type { InputAction } from '../../engine/types';

export interface TouchGamepadProps {
  visible: boolean;
  onAction: (action: InputAction) => void;
  onOpenMenu: () => void;
}

function detectTouchCapability(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const hasTouchPoints = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
  const hasOnTouch = 'ontouchstart' in window;
  return coarse || hasTouchPoints || hasOnTouch;
}

export function TouchGamepad({ visible, onAction, onOpenMenu }: TouchGamepadProps) {
  const [isTouch, setIsTouch] = useState<boolean>(() => detectTouchCapability());
  const repeatTimerRef = useRef<number | null>(null);
  const lastPointerFireRef = useRef<number>(0);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(pointer: coarse)');
    const update = () => setIsTouch(detectTouchCapability());
    mq.addEventListener('change', update);
    return () => {
      mq.removeEventListener('change', update);
    };
  }, []);

  const stopRepeat = () => {
    if (repeatTimerRef.current !== null) {
      window.clearInterval(repeatTimerRef.current);
      repeatTimerRef.current = null;
    }
  };

  useEffect(() => stopRepeat, []);

  if (!visible || !isTouch) {
    return null;
  }

  const startHold = (
    type: 'moveForward' | 'moveBack' | 'strafeLeft' | 'strafeRight' | 'turnLeft' | 'turnRight',
  ) => {
    stopRepeat();
    lastPointerFireRef.current = performance.now();
    onAction({ type, source: 'touch', repeat: false });
    repeatTimerRef.current = window.setInterval(() => {
      onAction({ type, source: 'touch', repeat: true });
    }, 220);
  };

  const handleDirectionalClick = (
    type: 'moveForward' | 'moveBack' | 'strafeLeft' | 'strafeRight' | 'turnLeft' | 'turnRight',
  ) => {
    // Avoid double-firing immediately after a pointerdown on the same tap
    if (performance.now() - lastPointerFireRef.current < 260) {
      return;
    }
    onAction({ type, source: 'touch', repeat: false });
  };

  return (
    <div
      class="touch-gamepad"
      data-testid="touch-gamepad"
      role="group"
      aria-label="Touch movement and action controls"
    >
      <div class="touch-dpad">
        <button
          type="button"
          class="touch-btn"
          data-testid="touch-turn-left"
          aria-label="Turn left"
          onPointerDown={() => startHold('turnLeft')}
          onPointerUp={stopRepeat}
          onPointerCancel={stopRepeat}
          onPointerLeave={stopRepeat}
          onClick={() => handleDirectionalClick('turnLeft')}
        >
          ↺
        </button>
        <button
          type="button"
          class="touch-btn"
          data-testid="touch-forward"
          aria-label="Move forward"
          onPointerDown={() => startHold('moveForward')}
          onPointerUp={stopRepeat}
          onPointerCancel={stopRepeat}
          onPointerLeave={stopRepeat}
          onClick={() => handleDirectionalClick('moveForward')}
        >
          ▲
        </button>
        <button
          type="button"
          class="touch-btn"
          data-testid="touch-turn-right"
          aria-label="Turn right"
          onPointerDown={() => startHold('turnRight')}
          onPointerUp={stopRepeat}
          onPointerCancel={stopRepeat}
          onPointerLeave={stopRepeat}
          onClick={() => handleDirectionalClick('turnRight')}
        >
          ↻
        </button>
        <button
          type="button"
          class="touch-btn"
          data-testid="touch-strafe-left"
          aria-label="Strafe left"
          onPointerDown={() => startHold('strafeLeft')}
          onPointerUp={stopRepeat}
          onPointerCancel={stopRepeat}
          onPointerLeave={stopRepeat}
          onClick={() => handleDirectionalClick('strafeLeft')}
        >
          ◀
        </button>
        <button
          type="button"
          class="touch-btn"
          data-testid="touch-back"
          aria-label="Move backward"
          onPointerDown={() => startHold('moveBack')}
          onPointerUp={stopRepeat}
          onPointerCancel={stopRepeat}
          onPointerLeave={stopRepeat}
          onClick={() => handleDirectionalClick('moveBack')}
        >
          ▼
        </button>
        <button
          type="button"
          class="touch-btn"
          data-testid="touch-strafe-right"
          aria-label="Strafe right"
          onPointerDown={() => startHold('strafeRight')}
          onPointerUp={stopRepeat}
          onPointerCancel={stopRepeat}
          onPointerLeave={stopRepeat}
          onClick={() => handleDirectionalClick('strafeRight')}
        >
          ▶
        </button>
      </div>

      <div class="touch-actions">
        <button
          type="button"
          class="touch-btn touch-btn-primary"
          data-testid="touch-interact"
          aria-label="Interact"
          onClick={() => onAction({ type: 'interact', source: 'touch' })}
        >
          Use
        </button>
        <button
          type="button"
          class="touch-btn"
          data-testid="touch-map"
          aria-label="Toggle map"
          onClick={() => onAction({ type: 'toggleMap', source: 'touch' })}
        >
          Map
        </button>
        <button
          type="button"
          class="touch-btn"
          data-testid="touch-menu"
          aria-label="Open settings menu"
          onClick={onOpenMenu}
        >
          Menu
        </button>
        <button
          type="button"
          class="touch-btn"
          data-testid="touch-inspector"
          aria-label="Toggle Dev Inspector"
          onClick={() => onAction({ type: 'toggleInspector', source: 'touch' })}
        >
          Dev
        </button>
      </div>
    </div>
  );
}
