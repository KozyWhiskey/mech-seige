import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { Banner, Button, Hazard } from './_ui/kit';
import { prefersReducedMotion } from '../hooks/useTicker';

const SEQUENCE = [
  'REACTOR ...................... ONLINE',
  'GYRO CALIBRATION ............. NOMINAL',
  'HARDPOINT BUS ................ LINKED',
  'TERRAIN MESH ................. LOADED',
  'PILOT CREDENTIALS ............ VERIFYING',
];

/**
 * Cold open — Neo Foundry brand composition over the industrial battlefield
 * backdrop while content + session restore. The structure matches the main-menu
 * mock (giant stacked title, tagline, hazard plate); CTAs live on Auth once
 * boot finishes, so this screen never gates the app behind a button press.
 */
export function BootScreen() {
  const boot = useStore((s) => s.boot);
  const bootPhase = useStore((s) => s.bootPhase);
  const bootError = useStore((s) => s.bootError);
  const [line, setLine] = useState(0);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void boot();
  }, [boot]);

  useEffect(() => {
    if (bootError) return;
    if (prefersReducedMotion()) {
      setLine(SEQUENCE.length);
      return;
    }
    const id = window.setInterval(() => {
      setLine((n) => (n >= SEQUENCE.length ? n : n + 1));
    }, 260);
    return () => window.clearInterval(id);
  }, [bootError]);

  return (
    <div className="nf-menu" id="main" data-screen="boot">
      <div className="nf-menu__backdrop" aria-hidden="true" />
      <div className="nf-menu__veil" aria-hidden="true" />

      <div className="nf-menu__stage">
        <header className="nf-menu__brand">
          <p className="nf-menu__plate">
            <span className="nf-menu__plate-mark">NEO FOUNDRY</span>
            <span className="nf-menu__plate-sub">FIELD TERMINAL · ACS</span>
          </p>
          <h1 className="nf-menu__title" aria-label="Mech Siege">
            <span className="nf-menu__title-mech">MECH</span>
            <span className="nf-menu__title-siege">SIEGE</span>
          </h1>
          <p className="nf-menu__tag">Turn-based artillery. Heat is the pressure valve.</p>
        </header>

        <div className="nf-menu__boot">
          <div className="nf-menu__console" aria-live="polite">
            {SEQUENCE.map((text, i) => (
              <div key={text} className="nf-menu__line" data-shown={i < line}>
                <span>{text}</span>
                <span className="nf-menu__ok">{i < line ? 'OK' : ''}</span>
              </div>
            ))}
          </div>

          <Hazard live={!bootError && bootPhase !== 'failed'} tone={bootError ? 'alert' : 'amber'} />

          {bootError ? (
            <div className="nf-menu__cta-row">
              <Banner code="startup_failed">{bootError}</Banner>
              <Button variant="primary" size="lg" className="nf-slab nf-slab--deploy" onClick={() => void boot()}>
                Retry startup
              </Button>
            </div>
          ) : (
            <p className="nf-menu__status u-stencil u-tiny">
              {bootPhase === 'session' ? 'Authenticating pilot' : 'Loading combat data'}
            </p>
          )}
        </div>
      </div>

      <div className="nf-menu__hazard-strip" aria-hidden="true" />
    </div>
  );
}
