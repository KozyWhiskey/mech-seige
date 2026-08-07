import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { Wordmark } from './_ui/Logo';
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
 * Cold open. Loads the content bundle and restores the session while the
 * startup sequence plays — the animation never gates the app, it just covers
 * the wait, and a failure is stated plainly with a retry.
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
    <div className="boot" id="main">
      <div className="boot__core">
        <div className={`boot__mark${bootError ? '' : ' boot__mark--live'}`}>
          <Wordmark size="xl" />
        </div>
        <p className="boot__tag">Turn-based artillery. Heat is the pressure valve.</p>

        <div className="boot__console" aria-live="polite">
          {SEQUENCE.map((text, i) => (
            <div key={text} className="boot__line" data-shown={i < line}>
              <span>{text}</span>
              <span className="boot__ok">{i < line ? 'OK' : ''}</span>
            </div>
          ))}
        </div>

        <Hazard live={!bootError && bootPhase !== 'failed'} tone={bootError ? 'alert' : 'amber'} />

        {bootError ? (
          <div className="stack" style={{ marginTop: 'var(--s5)' }}>
            <Banner code="startup_failed">{bootError}</Banner>
            <Button variant="primary" onClick={() => void boot()}>
              Retry startup
            </Button>
          </div>
        ) : (
          <p className="boot__status u-stencil u-tiny">
            {bootPhase === 'session' ? 'Authenticating pilot' : 'Loading combat data'}
          </p>
        )}
      </div>
    </div>
  );
}
