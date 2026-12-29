import { render } from 'preact';
import { GameRuntime } from './engine/game-runtime';
import { App } from './ui/App';
import './ui/styles/theme.css';

function bootstrap(): () => void {
  const appRoot = document.getElementById('app');
  const stageEl = document.getElementById('game-stage');
  const canvasEl = document.getElementById('game-canvas');

  const runtime = new GameRuntime();

  if (appRoot) {
    render(<App runtime={runtime} />, appRoot);
  }

  if (stageEl && canvasEl instanceof HTMLCanvasElement) {
    void runtime.init(stageEl, canvasEl);
  } else {
    runtime.webglUnavailable.value = true;
  }

  const cleanup = () => {
    runtime.dispose();
    if (appRoot) {
      render(null, appRoot);
    }
  };

  window.addEventListener('pagehide', cleanup, { once: true });
  return () => {
    window.removeEventListener('pagehide', cleanup);
    cleanup();
  };
}

const teardown = bootstrap();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    teardown();
  });
}
