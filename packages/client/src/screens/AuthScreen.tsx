import { useState } from 'react';
import { useStore } from '../store';
import { Banner } from './_ui/kit';
import { NFButton, NFPanel } from './_ui/foundry';
import { TextField } from './_ui/fields';

type Mode = 'guest' | 'login' | 'signup';

const PITCH: [string, string][] = [
  ['Heat', 'Power is always available. Using it repeatedly is not.'],
  ['Hardpoints', 'Your chassis decides what you can bring. Commit before the map.'],
  ['Components', 'Legs, core, arms. A clean torso shot is always better.'],
];

/**
 * Main menu — matched against `art/refs/neo-foundry-main-menu.png`.
 *
 * The ref is a pure menu: title lockup hard-left over the rubble scene, with
 * DEPLOY and HANGAR plates under it. The real game needs to authenticate here,
 * so the access form takes the plates' slot and the submit button keeps the
 * ref's red DEPLOY treatment — the composition, type and scene are unchanged.
 */
export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('guest');
  const authBusy = useStore((s) => s.authBusy);
  const authError = useStore((s) => s.authError);
  const clearAuthError = useStore((s) => s.clearAuthError);
  const playAsGuest = useStore((s) => s.playAsGuest);
  const logIn = useStore((s) => s.logIn);
  const signUp = useStore((s) => s.signUp);

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [local, setLocal] = useState<Record<string, string>>({});

  // Server-reported field problems win; local checks fill the gaps before the
  // round trip so the form never sends something it already knows is wrong.
  const fieldError = (name: string) => local[name] ?? authError?.fields?.[name];

  function switchMode(next: Mode) {
    setMode(next);
    setLocal({});
    clearAuthError();
  }

  function validate(): boolean {
    const errs: Record<string, string> = {};
    if (mode !== 'login') {
      const trimmed = displayName.trim();
      if (trimmed.length < 3) errs.displayName = 'Pick a callsign of at least 3 characters.';
      else if (trimmed.length > 20) errs.displayName = 'Callsigns cap at 20 characters.';
    }
    if (mode !== 'guest') {
      if (!/^\S+@\S+\.\S+$/.test(email.trim())) errs.email = 'Enter a valid email address.';
      if (password.length < 8) errs.password = 'Use at least 8 characters.';
      if (mode === 'signup' && confirm !== password) errs.confirmPassword = "Passwords don't match.";
    }
    setLocal(errs);
    return Object.keys(errs).length === 0;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (authBusy || !validate()) return;
    if (mode === 'guest') await playAsGuest(displayName.trim());
    else if (mode === 'login') await logIn(email.trim(), password);
    else await signUp(email.trim(), password, displayName.trim());
  }

  const cta = authBusy
    ? 'Working…'
    : mode === 'guest'
      ? 'Deploy'
      : mode === 'login'
        ? 'Log in'
        : 'Create account';

  return (
    <div className="menu" id="main">
      <div className="menu__scene" aria-hidden="true" />

      <div className="menu__left">
        <h1 className="menu__title">
          <span className="menu__word menu__word--mech">Mech</span>
          <span className="menu__word menu__word--siege">Siege</span>
        </h1>

        <p className="menu__tagline">
          <span>Steel. Fire. Dominion.</span>
          <i aria-hidden="true" />
        </p>

        <div className="menu__access">
          <NFPanel title="Pilot access" ticks>
            <div className="menu__modes" role="tablist" aria-label="Sign-in method">
              {(
                [
                  ['guest', 'Play as guest'],
                  ['login', 'Log in'],
                  ['signup', 'Sign up'],
                ] as [Mode, string][]
              ).map(([m, label]) => (
                <NFButton
                  key={m}
                  role="tab"
                  aria-selected={mode === m}
                  variant={mode === m ? 'bone' : 'dark'}
                  onClick={() => switchMode(m)}
                >
                  {label}
                </NFButton>
              ))}
            </div>

            {mode === 'guest' && (
              <p className="menu__lede">
                Straight into a match. Pick a callsign — you can attach an email later and keep
                everything you earn.
              </p>
            )}

            <form className="stack" onSubmit={submit} noValidate>
              {authError && !authError.fields?.email && !authError.fields?.password && (
                <Banner code={authError.code}>{authError.message}</Banner>
              )}

              {mode !== 'login' && (
                <TextField
                  label="Callsign"
                  value={displayName}
                  autoComplete="nickname"
                  maxLength={20}
                  placeholder="RAVEN-07"
                  error={fieldError('displayName')}
                  hint={
                    mode === 'guest'
                      ? 'Shown to other pilots in lobbies and the kill feed.'
                      : undefined
                  }
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              )}

              {mode !== 'guest' && (
                <>
                  <TextField
                    label="Email"
                    type="email"
                    value={email}
                    autoComplete="email"
                    placeholder="pilot@example.com"
                    error={fieldError('email')}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                  <TextField
                    label="Password"
                    type="password"
                    value={password}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    error={fieldError('password')}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </>
              )}

              {mode === 'signup' && (
                <TextField
                  label="Confirm password"
                  type="password"
                  value={confirm}
                  autoComplete="new-password"
                  error={fieldError('confirmPassword')}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              )}

              <NFButton type="submit" variant="red" size="lg" block disabled={authBusy}>
                <span className="menu__cta">
                  <span className="menu__cta-mark" aria-hidden="true">
                    ◈
                  </span>
                  {cta}
                </span>
              </NFButton>

              {mode === 'guest' && (
                <p className="menu__foot">
                  Already have an account?{' '}
                  <button type="button" className="linkbtn" onClick={() => switchMode('login')}>
                    Log in instead
                  </button>
                </p>
              )}
              {mode === 'login' && (
                <p className="menu__foot">
                  New here?{' '}
                  <button type="button" className="linkbtn" onClick={() => switchMode('guest')}>
                    Play as guest
                  </button>{' '}
                  — no email needed.
                </p>
              )}
              {mode === 'signup' && (
                <p className="menu__foot">
                  An account keeps your unlocks, presets and ladder rank across devices.
                </p>
              )}
            </form>
          </NFPanel>
        </div>

        <ul className="menu__pitch">
          {PITCH.map(([k, v]) => (
            <li key={k}>
              <b>{k}</b>
              <span>{v}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
