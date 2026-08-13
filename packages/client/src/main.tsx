import { createRoot } from 'react-dom/client';
import { App } from './app';
import { useStore } from './store';

// Neo Foundry's voice, bundled rather than CDN-linked so the refs' typography
// survives offline and first paint. Anton is the poster face (MECH / SIEGE),
// Saira Condensed carries panel headers and buttons, Barlow Condensed the
// prose, Azeret Mono every number — the refs set all data in a squarish mono.
import '@fontsource/anton/400.css';
import '@fontsource/saira-condensed/500.css';
import '@fontsource/saira-condensed/600.css';
import '@fontsource/saira-condensed/700.css';
import '@fontsource/barlow-condensed/400.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource-variable/azeret-mono';

import './styles/tokens.css';
import './styles/base.css';
import './styles/ui.css';
import './styles/foundry.css';
import './styles/screens.css';
import './styles/screens-neo.css';
import './styles/battle-neo.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('#root element missing from index.html');
}

// Dev-only handle for the art-direction screenshot harness, which drives the
// route machine directly (`__mechStore.getState().go('loadout')`) so a capture
// pass doesn't depend on clicking a path through every intermediate screen.
// Stripped from production builds by the `import.meta.env.DEV` guard.
if (import.meta.env.DEV) {
  (window as unknown as { __mechStore?: typeof useStore }).__mechStore = useStore;
}

// No <StrictMode>: MatchScreen's renderer effect owns a PixiJS Application
// bound directly to a canvas DOM node (render/index.ts, `app.init({ canvas
// })`). StrictMode's dev-only double-invoke (mount -> cleanup -> mount) races
// two Application instances to attach a WebGL context to the same canvas —
// only one wins, leaving the match screen's canvas permanently blank. This is
// a well-known PixiJS/React StrictMode incompatibility, not a Mech Siege bug;
// production builds don't run StrictMode regardless.
createRoot(container).render(<App />);
