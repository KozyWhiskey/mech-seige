import { createRoot } from 'react-dom/client';
import { App } from './app';
import './styles/tokens.css';
import './styles/base.css';
import './styles/ui.css';
import './styles/screens.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('#root element missing from index.html');
}

// No <StrictMode>: MatchScreen's renderer effect owns a PixiJS Application
// bound directly to a canvas DOM node (render/index.ts, `app.init({ canvas
// })`). StrictMode's dev-only double-invoke (mount -> cleanup -> mount) races
// two Application instances to attach a WebGL context to the same canvas —
// only one wins, leaving the match screen's canvas permanently blank. This is
// a well-known PixiJS/React StrictMode incompatibility, not a Mech Siege bug;
// production builds don't run StrictMode regardless.
createRoot(container).render(<App />);
