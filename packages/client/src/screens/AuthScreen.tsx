import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { Banner, Button, Hazard, Plate } from './_ui/kit';
import { TextField } from './_ui/fields';
import { HangarMechArt } from './_ui/HangarMechArt';

type Mode = 'guest' | 'login' | 'signup';

/**
 * Neo Foundry main menu — brand-first composition matching the concept mock:
 * full-bleed industrial battlefield, giant stacked MECH/SIEGE title, short
 * tagline, DEPLOY + HANGAR hard slabs, and the pilot-access plate.
 */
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
  const [panel, setPanel] = useState<'menu' | 'access'>('menu');

  const heroChassis = useMemo(() => {
    if (!content) return null;
    return (
      Object.values(content.chassis).find((c) => c.className === 'Siege') ??
      Object.values(content.chassis).find((c) => c.className === 'Bulwark') ??
      Object.values(content.chassis)[0] ??
      null
    );
  }, [content]);

  const fieldError = (name: string) => local[name] ?? authError?.fields?.[name];

  function switchMode(next: Mode) {
    setMode(next);
    setLocal({});
    clearAuthError();
    setPanel('access');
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

  function openDeploy() {
    setMode('guest');
    setLocal({});
    clearAuthError();
    setPanel('access');
  }

  function openHangar() {
    setMode('login');
    setLocal({});
    clearAuthError();
    setPanel('access');
  }

  return (
    <div className="nf-menu" id="main" data-screen="auth">
      <div className="nf-menu__backdrop" aria-hidden="true" />
      <div className="nf-menu__veil" aria-hidden="true" />

      <div className="nf-menu__stage nf-menu__stage--auth">
        <header className="nf-menu__brand">
          <p className="nf-menu__plate">
            <span className="nf-menu__plate-mark">NEO FOUNDRY</span>
            <span className="nf-menu__plate-sub">INDUSTRIAL ARTILLERY · v0.1</span>
          </p>
          <h1 className="nf-menu__title" aria-label="Mech Siege">
            <span className="nf-menu__title-mech">MECH</span>
            <span className="nf-menu__title-siege">SIEGE</span>
          </h1>
          <p className="nf-menu__tag">
            Eight mechs. One destructible map. Twenty seconds a turn.
          </p>
        </header>

        {panel === 'menu' ? (
          <div className="nf-menu__cta-row">
            <button type="button" className="nf-slab nf-slab--deploy" onClick={openDeploy}>
              <span className="nf-slab__index">01</span>
              <span className="nf-slab__title">DEPLOY</span>
              <span className="nf-slab__blurb">Drop in as guest — straight to the hangar</span>
            </button>
            <button type="button" className="nf-slab nf-slab--hangar" onClick={openHangar}>
              <span className="nf-slab__index">02</span>
              <span className="nf-slab__title">HANGAR</span>
              <span className="nf-slab__blurb">Log in to your bay, presets, and unlocks</span>
            </button>
          </div>
        ) : (
          <section className="nf-menu__access">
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

                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  block
                  className="nf-slab nf-slab--inline nf-slab--deploy"
                  disabled={authBusy}
                >
                  {authBusy
                    ? 'Working…'
                    : mode === 'guest'
                      ? 'DEPLOY'
                      : mode === 'login'
                        ? 'Enter hangar'
                        : 'Create account'}
                </Button>

                <button type="button" className="linkbtn" onClick={() => setPanel('menu')}>
                  ← Back to menu
                </button>
              </form>
            </Plate>
          </section>
        )}
      </div>

      <div className="nf-menu__hero-mech" aria-hidden="true">
        <HangarMechArt chassis={heroChassis} size={420} heat={72} />
      </div>

      <div className="nf-menu__hazard-strip" aria-hidden="true" />
    </div>
  );
}
