import { Component, useEffect } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { useStore } from './store';
import type { Route } from './store';
import { CommandBar } from './screens/_ui/Chrome';
import { Button } from './screens/_ui/kit';
import { BootScreen } from './screens/BootScreen';
import { AuthScreen } from './screens/AuthScreen';
import { OnboardingScreen } from './screens/OnboardingScreen';
import { HangarScreen } from './screens/HangarScreen';
import { LoadoutScreen } from './screens/LoadoutScreen';
import { PlayScreen } from './screens/PlayScreen';
import { LobbyScreen } from './screens/LobbyScreen';
import { MatchScreen } from './screens/MatchScreen';
import { ResultsScreen } from './screens/ResultsScreen';
import { ProvingGroundsScreen } from './screens/ProvingGroundsScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { LeaderboardScreen } from './screens/LeaderboardScreen';

/**
 * The whole app is one state machine: `store.route` says what's on screen,
 * `store.go` / `store.back` are the only ways to move between them. No
 * react-router — a turn-based game with a dozen screens doesn't need
 * history-API semantics, it needs a switch statement that can't drift from
 * the store that already tracks where the player is.
 *
 * Screens that own the whole viewport (boot, auth, match) render without the
 * persistent command bar; everything else gets it.
 */
// Hangar and loadout are art-directed against the Neo Foundry refs, which give
// each of them a full-bleed top bar of their own — the shared command bar would
// sit above a second navigation strip saying the same things.
const CHROMELESS: ReadonlySet<Route> = new Set([
  'boot',
  'auth',
  'onboarding',
  'match',
  'hangar',
  'loadout',
]);

function CurrentScreen({ route }: { route: Route }) {
  switch (route) {
    case 'boot':
      return <BootScreen />;
    case 'auth':
      return <AuthScreen />;
    case 'onboarding':
      return <OnboardingScreen />;
    case 'hangar':
      return <HangarScreen />;
    case 'loadout':
      return <LoadoutScreen />;
    case 'play':
      return <PlayScreen />;
    case 'lobby':
      return <LobbyScreen />;
    case 'match':
      return <MatchScreen />;
    case 'results':
      return <ResultsScreen />;
    case 'proving':
      return <ProvingGroundsScreen />;
    case 'settings':
      return <SettingsScreen />;
    case 'leaderboard':
      return <LeaderboardScreen />;
    default:
      return <HangarScreen />;
  }
}

/**
 * One thrown render error anywhere in a screen used to blank the entire app
 * to a black page with no recovery but a hard reload (found via live QA —
 * the leaderboard screen crashed on a client/server data-shape mismatch and
 * took the whole UI down with it). This is the backstop: a screen crash now
 * shows a recovery card instead, and "Back to hangar" routes around whatever
 * screen just failed.
 */
class ScreenErrorBoundary extends Component<
  { route: Route; children: ReactNode },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidUpdate(prev: { route: Route }) {
    if (this.state.error && prev.route !== this.props.route) {
      this.setState({ error: null });
    }
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    // eslint-disable-next-line no-console
    console.error('[ScreenErrorBoundary]', error, info.componentStack);
  }

  override render() {
    if (this.state.error) {
      return (
        <div className="match-empty" id="main">
          <p className="u-stencil">Screen crashed.</p>
          <p className="u-tiny u-dim">{this.state.error.message}</p>
          <Button
            variant="primary"
            onClick={() => {
              this.setState({ error: null });
              useStore.getState().go('hangar');
            }}
          >
            Back to hangar
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

function ToastStack() {
  const toasts = useStore((s) => s.toasts);
  const dismissToast = useStore((s) => s.dismissToast);
  if (!toasts.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          className="toast"
          data-kind={t.kind}
          style={{ pointerEvents: 'auto' }}
          onClick={() => dismissToast(t.id)}
        >
          {t.text}
        </button>
      ))}
    </div>
  );
}

export function App() {
  const route = useStore((s) => s.route);
  const settings = useStore((s) => s.settings);

  // Document-level settings: colorblind palette and scanlines are both keyed
  // off attributes tokens.css/base.css already select on, so applying them
  // is the whole job here.
  useEffect(() => {
    document.documentElement.dataset.palette = settings.colorblindSafe ? 'safe' : '';
  }, [settings.colorblindSafe]);

  const chromeless = CHROMELESS.has(route);

  return (
    <div className="app-root" data-scanlines={settings.scanlines ? undefined : 'off'}>
      <a href="#main" className="skip-link">
        Skip to main content
      </a>
      <div className="app-stage">
        {!chromeless && <CommandBar />}
        <ScreenErrorBoundary route={route}>
          <CurrentScreen route={route} />
        </ScreenErrorBoundary>
      </div>
      <ToastStack />
    </div>
  );
}
