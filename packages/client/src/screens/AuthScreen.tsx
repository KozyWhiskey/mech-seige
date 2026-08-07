import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { Wordmark } from './_ui/Logo';
import { Banner, Button, Eyebrow, Hazard, Plate } from './_ui/kit';
import { TextField } from './_ui/fields';
import { MechSilhouette } from './_ui/mech';

type Mode = 'guest' | 'login' | 'signup';

const PITCH = [
  ['Heat', 'Power is always available. Using it repeatedly is not.'],
  ['Hardpoints', 'Your chassis decides what you can bring. Commit before the map.'],
  ['Components', 'Legs, core, arms. A clean torso shot is always better.'],
];

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('guest');
  const content = useStore((s) => s.content);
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

  const heroChassis = useMemo(() => {
    if (!content) return null;
    return Object.values(content.chassis).find((c) => c.className === 'Bulwark') ?? Object.values(content.chassis)[0] ?? null;
  }, [content]);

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

  return (
    <div className="auth" id="main">
      <section className="auth__hero">
        <Wordmark size="lg" />
        <h1 className="auth__headline">
          Commit the build.
          <br />
          <span>Solve the shot.</span>
        </h1>
        <p className="auth__sub">
          Eight mechs, one destructible map, twenty seconds a turn. No unlock in this game buys
          damage — only options.
        </p>

        <ul className="auth__pitch">
          {PITCH.map(([k, v]) => (
            <li key={k}>
              <span className="auth__pitchk">{k}</span>
              <span className="auth__pitchv">{v}</span>
            </li>
          ))}
        </ul>

        <div className="auth__mech" aria-hidden="true">
          <MechSilhouette chassis={heroChassis} heat={68} size={300} weaponsTable={content?.weapons} />
        </div>
      </section>

      <section className="auth__panel">
        <Plate index="ACS" title="Pilot access" bracketed>
          <div className="seg auth__tabs" role="tablist" aria-label="Sign-in method">
            {(
              [
                ['guest', 'Play as guest'],
                ['login', 'Log in'],
                ['signup', 'Sign up'],
              ] as [Mode, string][]
            ).map(([m, label]) => (
              <button
                key={m}
                role="tab"
                type="button"
                className="seg__opt"
                aria-selected={mode === m}
                onClick={() => switchMode(m)}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === 'guest' && (
            <p className="auth__lede">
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
                hint={mode === 'guest' ? 'Shown to other pilots in lobbies and the kill feed.' : undefined}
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

            <Hazard live={authBusy} />

            <Button type="submit" variant="primary" size="lg" block disabled={authBusy}>
              {authBusy
                ? 'Working…'
                : mode === 'guest'
                  ? 'Drop in now'
                  : mode === 'login'
                    ? 'Log in'
                    : 'Create account'}
            </Button>

            {mode === 'guest' && (
              <p className="auth__foot">
                Already have an account?{' '}
                <button type="button" className="linkbtn" onClick={() => switchMode('login')}>
                  Log in instead
                </button>
              </p>
            )}
            {mode === 'login' && (
              <p className="auth__foot">
                New here?{' '}
                <button type="button" className="linkbtn" onClick={() => switchMode('guest')}>
                  Play as guest
                </button>{' '}
                — no email needed.
              </p>
            )}
            {mode === 'signup' && (
              <p className="auth__foot">
                An account keeps your unlocks, presets and ladder rank across devices.
              </p>
            )}
          </form>
        </Plate>
      </section>
    </div>
  );
}
