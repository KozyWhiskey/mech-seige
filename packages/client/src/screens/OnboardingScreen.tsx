import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { Button, Chip, Eyebrow, Hazard, Modal, Plate } from './_ui/kit';
import { TextField } from './_ui/fields';
import { SlotBadge } from './_ui/mech';
import { HangarMechArt } from './_ui/HangarMechArt';

type Step = 'chassis' | 'name' | 'tutorial';

const STEPS: [Step, string][] = [
  ['chassis', 'Requisition'],
  ['name', 'Registry'],
  ['tutorial', 'Checkout'],
];

/**
 * First-run flow. Three beats — pick a chassis, name it, then the tutorial
 * offer. Skipping is available but never accidental: it costs a confirmation.
 */
export function OnboardingScreen() {
  const content = useStore((s) => s.content);
  const profile = useStore((s) => s.profile);
  const finishOnboarding = useStore((s) => s.finishOnboarding);
  const go = useStore((s) => s.go);

  const chassisList = useMemo(
    () => (content ? Object.values(content.chassis) : []),
    [content],
  );
  const starters = useMemo(() => {
    const unlocked = new Set(profile?.unlocks.chassis ?? []);
    const list = chassisList.filter((c) => unlocked.size === 0 || unlocked.has(c.id));
    return list.length ? list : chassisList;
  }, [chassisList, profile]);

  const [step, setStep] = useState<Step>('chassis');
  const [chassisId, setChassisId] = useState<string>('');
  const [mechName, setMechName] = useState('');
  const [confirmSkip, setConfirmSkip] = useState<null | 'flow' | 'tutorial'>(null);

  const selected = starters.find((c) => c.id === chassisId) ?? null;
  const stepIndex = STEPS.findIndex(([s]) => s === step);

  async function commit(then: 'proving' | 'hangar') {
    await finishOnboarding(chassisId || starters[0]?.id || '', mechName);
    go(then);
  }

  return (
    <main className="onboard" id="main">
      <div className="onboard__head">
        <Eyebrow>Pilot induction</Eyebrow>
        <h1 className="screen-title">Requisition your first mech</h1>
        <ol className="stepper" aria-label="Progress">
          {STEPS.map(([s, label], i) => (
            <li key={s} data-state={i < stepIndex ? 'done' : i === stepIndex ? 'now' : 'todo'}>
              <span className="stepper__n u-mono">{String(i + 1).padStart(2, '0')}</span>
              <span className="stepper__l">{label}</span>
            </li>
          ))}
        </ol>
      </div>

      {step === 'chassis' && (
        <>
          <p className="onboard__lede">
            Chassis is a pre-match commitment — it decides what you can carry and how fast you
            cool. You can requisition the others as you level.
          </p>
          <div className="chassis-grid">
            {starters.map((c) => (
              <button
                key={c.id}
                type="button"
                className="chassis-card"
                aria-pressed={c.id === chassisId}
                onClick={() => setChassisId(c.id)}
              >
                <div className="chassis-card__art">
                  <HangarMechArt chassis={c} size={150} heat={0} weaponsTable={content?.weapons} />
                </div>
                <div className="chassis-card__body">
                  <h3 className="chassis-card__name">{c.name}</h3>
                  <p className="chassis-card__class u-stencil u-tiny">
                    {c.className} · {c.tons}t
                  </p>
                  <div className="row" style={{ gap: 4, margin: 'var(--s2) 0' }}>
                    {c.hardpoints.map((h, i) => (
                      <SlotBadge key={i} size={h} />
                    ))}
                  </div>
                  <p className="chassis-card__desc">{c.description}</p>
                </div>
              </button>
            ))}
          </div>
          <div className="onboard__foot">
            <Button variant="ghost" onClick={() => setConfirmSkip('flow')}>
              Skip setup
            </Button>
            <Button variant="primary" disabled={!selected} onClick={() => setStep('name')}>
              Take the {selected?.name ?? 'chassis'}
            </Button>
          </div>
        </>
      )}

      {step === 'name' && selected && (
        <div className="onboard__name">
          <Plate index="REG" title="Unit registry" bracketed>
            <div className="onboard__namegrid">
              <div className="onboard__nameart">
                <HangarMechArt chassis={selected} size={230} heat={22} weaponsTable={content?.weapons} />
              </div>
              <div className="stack">
                <p className="onboard__lede" style={{ margin: 0 }}>
                  Every mech carries a name on its registry plate. Yours shows up in the kill
                  feed, so make it count.
                </p>
                <TextField
                  label="Unit name"
                  value={mechName}
                  maxLength={24}
                  autoFocus
                  placeholder="IRONBACK"
                  hint="Up to 24 characters. You can rename it any time in the hangar."
                  onChange={(e) => setMechName(e.target.value)}
                />
                <div className="row row--wrap">
                  {['IRONBACK', 'HALLOWPOINT', 'DUST DEVIL', 'LAST CALL'].map((n) => (
                    <button key={n} type="button" className="linkbtn" onClick={() => setMechName(n)}>
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </Plate>
          <div className="onboard__foot">
            <Button variant="ghost" onClick={() => setStep('chassis')}>
              Back
            </Button>
            <Button
              variant="primary"
              disabled={mechName.trim().length < 2}
              onClick={() => setStep('tutorial')}
            >
              Register unit
            </Button>
          </div>
        </div>
      )}

      {step === 'tutorial' && (
        <div className="onboard__tutorial">
          <Plate index="PG1" title="Proving Grounds" tone="live" bracketed>
            <Hazard live />
            <div className="stack" style={{ marginTop: 'var(--s4)' }}>
              <h2 className="onboard__bigline">
                Eight scenarios. One system each.
              </h2>
              <p className="onboard__lede" style={{ margin: 0 }}>
                Arc, wind, heat, components, terrain, delay, utility, siege. About six minutes
                total, and it's the fastest way to stop losing to wind.
              </p>
              <div className="row row--wrap">
                <Chip tone="amber">Recommended</Chip>
                <Chip>~6 min</Chip>
                <Chip>Awards salvage</Chip>
              </div>
            </div>
          </Plate>
          <div className="onboard__foot">
            <Button variant="ghost" onClick={() => setConfirmSkip('tutorial')}>
              Skip the tutorial
            </Button>
            <Button variant="primary" size="lg" onClick={() => void commit('proving')}>
              Start Proving Grounds
            </Button>
          </div>
        </div>
      )}

      {confirmSkip && (
        <Modal
          title={confirmSkip === 'flow' ? 'Skip mech setup?' : 'Skip the tutorial?'}
          index="!"
          tone="alert"
          onClose={() => setConfirmSkip(null)}
          actions={
            <>
              <Button variant="ghost" onClick={() => setConfirmSkip(null)}>
                Keep going
              </Button>
              <Button variant="danger" onClick={() => void commit('hangar')}>
                Skip to hangar
              </Button>
            </>
          }
        >
          <p>
            {confirmSkip === 'flow'
              ? "You'll start with a default Skirmisher and no saved preset. Everything here is available later in the hangar."
              : 'Wind and heat decide most early matches. You can launch the Proving Grounds any time from the main menu.'}
          </p>
        </Modal>
      )}
    </main>
  );
}
