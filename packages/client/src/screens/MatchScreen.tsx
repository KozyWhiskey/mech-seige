import { useEffect, useRef, useState } from 'react';
import { fixed, JUMP_COST, moveCostPerTick, TICKS_PER_SECOND } from '@mech/sim';
import type { MechId } from '@mech/sim';
import { isLocalTurn, useStore } from '../store';
import { Button, Chip, Modal } from './_ui/kit';
import { HeatBar, SectionPips, ShieldBar, SlotBadge, teamColor } from './_ui/mech';
import { useKeybinds, keyLabel } from '../hooks/useKeybinds';
import { useTicker } from '../hooks/useTicker';

/**
 * Owns the canvas + MatchRenderer lifecycle and every piece of HUD chrome
 * layered on top. The renderer is the single source of visual truth for the
 * battlefield; everything here either reads MatchState/store projections or
 * forwards intent back through the store's aim draft.
 */
interface RendererLike {
  init(): Promise<void>;
  destroy(): void;
  resize(width: number, height: number): void;
  setState(state: unknown): void;
  playResolution(events: unknown[]): Promise<void>;
  setLocalControl(mechId: MechId | null): void;
  setAimPreview(angleDeg: number, power: number, weaponId?: string | null): void;
  getAim(): { angleDeg: number; power: number };
  setGhost(angleDeg: number, power: number): void;
  setAnimationSpeed(mult: number): void;
  setBinds(binds: Partial<Record<'angleUp' | 'angleDown' | 'powerUp' | 'powerDown' | 'fire', string>>): void;
}

export function MatchScreen() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<RendererLike | null>(null);
  const content = useStore((s) => s.content);
  const matchState = useStore((s) => s.matchState);
  const matchLabel = useStore((s) => s.matchLabel);
  const localMechIds = useStore((s) => s.localMechIds);
  const aim = useStore((s) => s.aim);
  const settings = useStore((s) => s.settings);
  const animating = useStore((s) => s.animating);
  const commandInFlight = useStore((s) => s.commandInFlight);
  const paused = useStore((s) => s.paused);
  const killFeed = useStore((s) => s.killFeed);
  const popups = useStore((s) => s.popups);
  const lastShot = useStore((s) => s.lastShot);
  const inspectedMechId = useStore((s) => s.inspectedMechId);
  const inspectMech = useStore((s) => s.inspectMech);
  const attachRenderer = useStore((s) => s.attachRenderer);
  const setAim = useStore((s) => s.setAim);
  const setAimFromController = useStore((s) => s.setAimFromController);
  const selectHardpoint = useStore((s) => s.selectHardpoint);
  const queueMove = useStore((s) => s.queueMove);
  const fire = useStore((s) => s.fire);
  const passTurn = useStore((s) => s.passTurn);
  const setPaused = useStore((s) => s.setPaused);
  const skipAnimation = useStore((s) => s.skipAnimation);
  const quitMatch = useStore((s) => s.quitMatch);
  const expirePopups = useStore((s) => s.expirePopups);
  const [rendererError, setRendererError] = useState<string | null>(null);

  const local = isLocalTurn(useStore.getState());
  const active = matchState?.mechs[matchState.activeMechId] ?? null;
  const localAlive = localMechIds.some((id) => matchState?.mechs[id]?.alive);
  const spectating = matchState && !localAlive;

  // ---- renderer lifecycle -------------------------------------------------
  // Depends on `!!matchState`, not just `content`: the <canvas> below is only
  // in the DOM once matchState is non-null (see the early-return placeholder
  // a few lines down), but `content` loads once at boot and is already stable
  // by the time this component first mounts. With `[content]` alone, this
  // effect fired exactly once — on that first mount, before matchState (and
  // therefore the canvas) existed — saw a null canvasRef, and silently
  // returned early. It never got a second chance once the canvas appeared,
  // because its only dependency never changed again. Net effect: the match
  // screen's canvas stayed permanently unattached to any renderer.
  //
  // Aim HUD sync is throttled: AimController owns the live dial at 60fps; pushing
  // every frame into Zustand re-rendered this entire HUD and was a major lag source.
  const aimHudRaf = useRef(0);
  const pendingAimHud = useRef<{ angleDeg: number; power: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!canvasRef.current || !content) return;
      try {
        const mod = await import('../render');
        const flushAimHud = () => {
          aimHudRaf.current = 0;
          const pending = pendingAimHud.current;
          if (!pending) return;
          pendingAimHud.current = null;
          setAimFromController(pending.angleDeg, pending.power);
        };
        const renderer = new mod.MatchRenderer({
          canvas: canvasRef.current,
          content,
          onAimChange: (angleDeg, power) => {
            pendingAimHud.current = { angleDeg, power };
            if (!aimHudRaf.current) {
              // ~10 Hz HUD readout — arc stays at full framerate via AimController.
              aimHudRaf.current = window.setTimeout(flushAimHud, 100) as unknown as number;
            }
          },
          onFire: (angleDeg, power) => {
            // Lock store to the arc, then fire — matches Space and the HUD button path.
            setAimFromController(angleDeg, power);
            useStore.getState().fire();
          },
          onMoveIntent: (dir, ticks) => queueMove(dir, ticks),
          onMechClick: (mechId) => useStore.getState().inspectMech(mechId),
          binds: useStore.getState().settings.binds,
        }) as unknown as RendererLike;
        await renderer.init();
        if (cancelled) {
          renderer.destroy();
          return;
        }
        rendererRef.current = renderer;
        attachRenderer(renderer as unknown as Parameters<typeof attachRenderer>[0]);
        const r = wrapRef.current?.getBoundingClientRect();
        if (r) renderer.resize(r.width, r.height);
      } catch (err) {
        setRendererError((err as Error)?.message ?? 'Renderer failed to start.');
      }
    })();
    return () => {
      cancelled = true;
      if (aimHudRaf.current) window.clearTimeout(aimHudRaf.current);
      aimHudRaf.current = 0;
      pendingAimHud.current = null;
      attachRenderer(null);
      rendererRef.current?.destroy();
      rendererRef.current = null;
    };
    // Re-runs once matchState first arrives (canvas mounts) and otherwise
    // stays put across the frequent matchState updates during play.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, !!matchState]);

  // Keeps the renderer's aim/fire keys in sync if the player rebinds them in
  // Settings mid-match. AimController is the sole reader of these binds
  // (see render/aim.ts) — this is the only place they're pushed to it.
  useEffect(() => {
    rendererRef.current?.setBinds(settings.binds);
  }, [settings.binds]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      rendererRef.current?.resize(r.width, r.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!popups.length) return;
    const id = window.setInterval(() => expirePopups(), 300);
    return () => window.clearInterval(id);
  }, [popups.length, expirePopups]);

  // ---- keybinds -------------------------------------------------------------
  // `fire`/`angleUp`/`angleDown`/`powerUp`/`powerDown` are deliberately absent
  // here: AimController (render/aim.ts) is their sole handler now. Both used
  // to listen for the same keys — most visibly, Space fired an actual shot
  // immediately (with whatever stale angle/power sat in the store) at the
  // same instant AimController was starting its own hold-to-fire gesture on
  // the identical keypress, so one press could fire twice with two different
  // aim values, and the held arrow keys fought over meaning angle or power.
  const canAct = local && !animating && !commandInFlight && !paused && !spectating;
  const armsOffline = !!active?.sections.arms.destroyed;
  const selectedAmmo = active ? active.ammo[aim.hardpointIndex] : 0;
  const canFire = canAct && !armsOffline && selectedAmmo !== 0;
  const turnPhase: 'yours' | 'resolving' | 'waiting' | 'spectating' = spectating
    ? 'spectating'
    : animating || commandInFlight
      ? 'resolving'
      : local
        ? 'yours'
        : 'waiting';
  useKeybinds(
    settings.binds,
    {
      weapon1: () => selectHardpoint(0),
      weapon2: () => selectHardpoint(1),
      weapon3: () => selectHardpoint(2),
      weapon4: () => selectHardpoint(3),
      moveLeft: () => queueMove(-1, 5),
      moveRight: () => queueMove(1, 5),
      jump: () => setAim({ jump: !aim.jump }),
      deploy: () => setAim({ toggleDeploy: !aim.toggleDeploy }),
      skipAnimation: () => skipAnimation(),
      pause: () => setPaused(!paused),
    },
    true,
  );

  // The countdown re-syncs to MatchState.deadlineTick/tick — the authoritative
  // source — every time either changes, then ticks down in real wall-clock
  // time between updates (sim ticks only advance while a shot/move is being
  // resolved, not while a player is idly deciding, so a pure
  // `deadlineTick - tick` read stays frozen and never visibly counts down).
  // The previous version kept its own wall clock keyed off `turnIndex`
  // alone: if that ref's reset never fired for a given turn transition, the
  // countdown just kept draining through earlier turns' animation time and
  // sat at 0 for the rest of the game — read live as a permanently stuck
  // "0 SEC" colliding with the sidebar. useTicker just forces a re-render
  // every 250ms so the wall-clock component recomputes; it doesn't own the value.
  useTicker(250, !!matchState && matchState.phase !== 'ended');
  const deadlineRef = useRef<{ tick: number; deadlineTick: number; capturedAt: number }>({
    tick: -1,
    deadlineTick: -1,
    capturedAt: performance.now(),
  });
  if (
    matchState &&
    (deadlineRef.current.tick !== matchState.tick ||
      deadlineRef.current.deadlineTick !== matchState.deadlineTick)
  ) {
    deadlineRef.current = {
      tick: matchState.tick,
      deadlineTick: matchState.deadlineTick,
      capturedAt: performance.now(),
    };
  }
  const totalSeconds = matchState ? matchState.config.turnTimeTicks / TICKS_PER_SECOND : 20;
  const remaining = matchState
    ? Math.max(
        0,
        Math.round(
          (matchState.deadlineTick - matchState.tick) / TICKS_PER_SECOND -
            (performance.now() - deadlineRef.current.capturedAt) / 1000,
        ),
      )
    : Math.round(totalSeconds);
  const urgent = remaining <= 5;

  // Auto-fire when the visible countdown hits 0, using whatever angle/power
  // is currently dialed in (power carries over between turns — see
  // `resetAimForTurn` — so this fires a real shot, not a blank, even if the
  // player never touched the aim controls this turn). This races the
  // authoritative turn-deadline timer (server / LocalTransport, which submits
  // a plain pass if nothing arrives in time) rather than replacing it: if the
  // real deadline is reached first, that pass still goes through as the
  // safety net, same as before this existed.
  const autoFiredTurnRef = useRef<number | null>(null);
  useEffect(() => {
    if (!matchState || !canAct) return;
    if (remaining > 0) return;
    if (autoFiredTurnRef.current === matchState.turnIndex) return;
    autoFiredTurnRef.current = matchState.turnIndex;
    // Arms offline / dry ammo: pass rather than wedging on a refused Fire.
    if (canFire) fire();
    else passTurn();
  }, [remaining, canAct, canFire, matchState, fire, passTurn]);

  if (!matchState) {
    return (
      <div className="match-empty" id="main">
        <p className="u-stencil">No active match.</p>
        <Button variant="primary" onClick={quitMatch}>Back to hangar</Button>
      </div>
    );
  }

  const chassis = active && content ? content.chassis[active.chassisId] : null;
  const inspected =
    inspectedMechId !== null ? (matchState.mechs[inspectedMechId] ?? null) : null;
  const inspectedChassis = inspected && content ? content.chassis[inspected.chassisId] : null;
  // Charge, not ticks — the bar has to drain at the rate the sim actually
  // spends, which is 1.5x in critical heat and 2x on destroyed legs.
  const moveUsed = active
    ? aim.moves.reduce((n, m) => n + m.ticks, 0) * moveCostPerTick(active) +
      (aim.jump ? JUMP_COST : 0)
    : 0;

  return (
    <div className="matchhud" id="main">
      <div ref={wrapRef} className="matchhud__canvas">
        <canvas ref={canvasRef} aria-label={`${matchLabel} battlefield`} />
        {rendererError && (
          <div className="matchhud__rendererdown">
            <p className="u-stencil">Renderer unavailable</p>
            <p className="u-tiny u-dim">{rendererError}</p>
          </div>
        )}
        {spectating && (
          <div className="matchhud__spectate">
            <span className="u-stencil">Spectating</span>
          </div>
        )}
      </div>

      {/* ---- top: turn queue + timer ---------------------------------- */}
      <div className="matchhud__top">
        <ol className="turnqueue" aria-label="Turn order">
          {matchState.queue.slice(0, 6).map((q, i) => {
            const m = matchState.mechs[q.mechId];
            if (!m) return null;
            return (
              <li key={`${q.mechId}-${i}`} className="turnqueue__item" data-active={q.mechId === matchState.activeMechId}>
                <span className="turnqueue__dot" style={{ background: teamColor(m.team) }} />
                <span className="u-tiny">{m.name}</span>
              </li>
            );
          })}
        </ol>
        <div
          className="windbanner"
          title={`Wind ${fixed.toFloat(matchState.wind.strength).toFixed(1)}, blowing ${matchState.wind.direction === 1 ? 'right' : 'left'}`}
        >
          <span className="windbanner__label u-stencil">Wind</span>
          <span
            className="windbanner__arrow"
            aria-hidden="true"
            style={{ transform: matchState.wind.direction === 1 ? 'scaleX(1)' : 'scaleX(-1)' }}
          >
            &#10132;
          </span>
          <span className="windbanner__val u-mono">
            {fixed.toFloat(matchState.wind.strength).toFixed(1)}
          </span>
        </div>
        <div className="turntimer" data-urgent={urgent}>
          <span className="u-mono turntimer__n">{remaining}</span>
          <span className="u-tiny u-stencil">sec</span>
        </div>
      </div>

      {turnPhase === 'yours' && (
        <div className="matchhud__callout" data-phase="yours" aria-live="assertive">
          <span className="u-stencil">Your turn</span>
        </div>
      )}
      {turnPhase === 'resolving' && (
        <div className="matchhud__callout" data-phase="resolving" aria-live="polite">
          <span className="u-stencil">{commandInFlight && !animating ? 'Submitting…' : 'Resolving…'}</span>
        </div>
      )}
      {turnPhase === 'waiting' && (
        <div className="matchhud__callout" data-phase="waiting" aria-live="polite">
          <span className="u-stencil">Enemy turn</span>
        </div>
      )}

      {/* ---- kill feed ---------------------------------------------------- */}
      <ul className="killfeed" aria-live="polite">
        {killFeed.slice(-5).map((k) => (
          <li key={k.id} className="killfeed__row" data-accent={k.accent}>
            {k.text}
          </li>
        ))}
      </ul>

      {/* ---- damage popups ------------------------------------------------ */}
      <ul className="popupfeed" aria-hidden="true">
        {popups.slice(-6).map((p) => {
          const m = matchState.mechs[p.mechId];
          return (
            <li key={p.id} className="popupfeed__row" data-direct={p.direct}>
              -{p.amount} {m?.name ?? ''} {p.section}
            </li>
          );
        })}
      </ul>

      {/* ---- right sidebar: active mech readouts ------------------------- */}
      {active && (
        <div className="matchhud__side">
          {/* Roster: every mech at a glance. Click a row (or the mech itself on
              the battlefield) to pin its details in the card below. */}
          <div className="roster" role="list" aria-label="Mech status">
            {matchState.mechs.map((m) => {
              const isActive = m.id === matchState.activeMechId;
              const isMine = localMechIds.includes(m.id);
              const isInspected = m.id === inspectedMechId;
              const core = m.sections.torso;
              const corePct = core.maxHp > 0 ? (core.hp / core.maxHp) * 100 : 0;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="listitem"
                  className="roster__row"
                  data-active={isActive}
                  data-inspected={isInspected}
                  data-dead={!m.alive}
                  onClick={() => inspectMech(m.id)}
                  title={`${m.name} — core ${core.hp}/${core.maxHp}, heat ${Math.round(m.heat)}`}
                >
                  <span className="roster__dot" style={{ background: teamColor(m.team) }} />
                  <span className="roster__name">
                    {m.name}
                    {isMine && <span className="roster__you">YOU</span>}
                  </span>
                  <span className="roster__bars">
                    <span className="roster__bar" title={`Core ${core.hp}/${core.maxHp}`}>
                      <span
                        className="roster__barfill"
                        style={{ width: `${corePct}%`, background: 'var(--sec-torso)' }}
                      />
                    </span>
                    <span className="roster__bar roster__bar--heat" title={`Heat ${Math.round(m.heat)}`}>
                      <span
                        className="roster__barfill"
                        style={{
                          width: `${Math.min(100, m.heat)}%`,
                          background:
                            m.heat >= 85
                              ? 'var(--heat-critical)'
                              : m.heat >= 60
                                ? 'var(--heat-elevated)'
                                : 'var(--heat-nominal)',
                        }}
                      />
                    </span>
                  </span>
                  <span className="roster__hp u-mono">{m.alive ? core.hp : '—'}</span>
                </button>
              );
            })}
          </div>

          {/* Read-only detail for a pinned mech. Only shown when it isn't the
              one already detailed by the control card below. */}
          {inspected && inspected.id !== active.id && (
            <div className="mechcard mechcard--inspect">
              <div className="row row--between">
                <span className="u-stencil">{inspected.name}</span>
                <Chip tone={inspected.alive ? 'amber' : 'bad'}>
                  {inspected.alive ? inspectedChassis?.className ?? 'Mech' : 'Destroyed'}
                </Chip>
              </div>
              <HeatBar heat={inspected.heat} compact />
              <ShieldBar shield={inspected.shield} turns={inspected.shieldTurns} />
              <SectionPips sections={inspected.sections} compact />
              <div className="inspect__loadout">
                {inspected.loadout.hardpoints.map((wid, i) => {
                  const w = wid && content ? content.weapons[wid] : null;
                  const ammo = inspected.ammo[i];
                  return (
                    <div key={i} className="inspect__hp">
                      <span className="u-tiny u-dim">{w ? w.name : 'Empty'}</span>
                      {w && (
                        <span className="u-mono u-tiny">{ammo === -1 ? '∞' : ammo}</span>
                      )}
                    </div>
                  );
                })}
              </div>
              <button type="button" className="linkbtn u-tiny" onClick={() => inspectMech(null)}>
                Close
              </button>
            </div>
          )}

          <div className="mechcard">
            <div className="row row--between">
              <span className="u-stencil">{active.name}</span>
              <Chip
                tone={
                  !active.alive
                    ? 'bad'
                    : turnPhase === 'yours'
                      ? 'ok'
                      : turnPhase === 'resolving'
                        ? 'amber'
                        : 'amber'
                }
              >
                {!active.alive
                  ? 'Down'
                  : turnPhase === 'yours'
                    ? 'Your turn'
                    : turnPhase === 'resolving'
                      ? 'Resolving'
                      : 'Waiting'}
              </Chip>
            </div>
            <div className="mechcard__vitals">
              <div className="vital">
                <span className="vital__k u-tiny u-dim">Heat</span>
                <HeatBar heat={active.heat} compact />
              </div>
              <div className="vital">
                <span className="vital__k u-tiny u-dim">
                  Shield{active.shieldTurns > 0 ? ` · ${active.shieldTurns}t` : ''}
                </span>
                <ShieldBar shield={active.shield} turns={active.shieldTurns} />
              </div>
              <div className="vital">
                <span className="vital__k u-tiny u-dim">Armor</span>
                <SectionPips sections={active.sections} compact />
              </div>
              <div className="vital vital--move">
                <span className="vital__k u-tiny u-dim">Move</span>
                <div className="meter u-grow" style={{ height: 6 }}>
                  <div
                    className="meter__fill"
                    style={{
                      width: `${chassis ? Math.max(0, (100 * (active.moveRemaining - moveUsed)) / chassis.moveBudget) : 0}%`,
                      background: 'var(--coolant)',
                    }}
                  />
                </div>
                <span className="u-mono u-tiny">
                  {Math.max(0, Math.round(active.moveRemaining - moveUsed))}
                  {aim.jump ? ' ·J' : ''}
                </span>
              </div>
            </div>
          </div>

          <div className="weaponpicker" role="listbox" aria-label="Hardpoints">
            {active.loadout.hardpoints.map((weaponId, i) => {
              const weapon = weaponId && content ? content.weapons[weaponId] : null;
              const ammo = active.ammo[i];
              const empty = !weapon;
              const dry = !!weapon && ammo === 0;
              const offline = active.sections.arms.destroyed;
              return (
                <button
                  key={i}
                  type="button"
                  role="option"
                  aria-selected={aim.hardpointIndex === i}
                  className="weaponpicker__slot"
                  data-active={aim.hardpointIndex === i}
                  data-dry={dry || undefined}
                  data-offline={offline || undefined}
                  disabled={empty || dry || offline || !canAct}
                  onClick={() => selectHardpoint(i)}
                >
                  <SlotBadge size={weapon?.slot ?? 'S'} filled={!!weapon} />
                  <span className="weaponpicker__body u-grow">
                    <span className="u-tiny">{weapon?.name ?? 'Empty'}</span>
                    {weapon && (
                      <span className="weaponpicker__meta u-mono u-tiny u-dim">
                        {weapon.heat}° · {ammo < 0 ? '∞' : `${ammo} rnd`}
                      </span>
                    )}
                  </span>
                  <span className="btn__key">{i + 1}</span>
                </button>
              );
            })}
          </div>

          <div className="aimreadout">
            <div className="readout">
              <span className="readout__k">Angle</span>
              <span className="readout__v u-mono">{Math.round(aim.angleDeg)}°</span>
            </div>
            <div className="readout">
              <span className="readout__k">Power</span>
              <span className="readout__v u-mono">{Math.round(aim.power)}%</span>
            </div>
          </div>

          {lastShot && (
            <div className="lastshot" title="Your previous shot — the faint arc on the battlefield">
              <span className="lastshot__k u-stencil">Last shot</span>
              <span className="lastshot__v u-mono">
                {Math.round(lastShot.angleDeg)}° · {Math.round(lastShot.power)}%
              </span>
            </div>
          )}

          {aim.moves.length > 0 && (
            <p className="u-tiny u-dim" style={{ margin: 0 }}>
              Move queued — destination ghost on the field
              {aim.jump ? ' · jump armed' : ''}
            </p>
          )}

          <div className="row row--wrap" style={{ gap: 'var(--s2)' }}>
            {/* Jump was bound to a key with no on-screen presence at all, and
                `jumpMech` refuses outright when `jumpPower` is 0 — which is three
                of the four chassis. Pressing it did nothing, visibly or
                otherwise. Now it shows its state and says when the mech has no
                jets. */}
            <Button
              size="sm"
              variant={aim.jump ? 'primary' : 'ghost'}
              onClick={() => setAim({ jump: !aim.jump })}
              disabled={!canAct || !chassis?.jumpPower || active.sections.legs.destroyed}
              hotkey={keyLabel(settings.binds.jump)}
              title={
                !chassis?.jumpPower
                  ? `${chassis?.className ?? 'This chassis'} has no jump jets`
                  : active.sections.legs.destroyed
                    ? 'Jump jets are offline with destroyed legs'
                    : `Jump jets — ${JUMP_COST} charge`
              }
            >
              {aim.jump ? 'Jets armed' : 'Jump'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAim({ toggleDeploy: !aim.toggleDeploy })} disabled={!chassis?.canDeploy || !!active?.deployed}>
              {active?.deployed ? 'Deployed' : aim.toggleDeploy ? 'Confirm deploy' : 'Deploy'}
            </Button>
            <Button size="sm" variant="ghost" onClick={passTurn} disabled={!canAct}>
              Pass
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={fire}
              disabled={!canFire}
              hotkey={keyLabel(settings.binds.fire)}
              title={
                armsOffline
                  ? 'Hardpoint offline — arms destroyed'
                  : selectedAmmo === 0
                    ? 'Out of ammo — switch hardpoint or pass'
                    : undefined
              }
            >
              Fire
            </Button>
          </div>

          <div className="row row--between" style={{ marginTop: 'var(--s3)' }}>
            <div className="row" style={{ gap: 6 }} title={`Wind ${fixed.toFloat(matchState.wind.strength).toFixed(1)}`}>
              <span className="u-tiny u-dim">Wind</span>
              <span className="u-mono">
                {matchState.wind.direction === 1 ? '→' : '←'} {fixed.toFloat(matchState.wind.strength).toFixed(1)}
              </span>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <span className="u-tiny u-dim">Gravity</span>
              <span className="u-mono">{fixed.toFloat(matchState.gravity).toFixed(3)}</span>
            </div>
          </div>

          <Button size="sm" variant="ghost" block onClick={skipAnimation} disabled={!animating}>
            Skip animation ({settings.animationSpeed}×)
          </Button>
          <Button size="sm" variant="ghost" block onClick={() => setPaused(true)}>
            Pause
          </Button>
        </div>
      )}

      {paused && (
        <Modal
          title="Match paused"
          index="II"
          onClose={() => setPaused(false)}
          actions={
            <>
              <Button variant="ghost" onClick={() => setPaused(false)}>Resume</Button>
              <Button variant="danger" onClick={quitMatch}>Quit match</Button>
            </>
          }
        >
          <p>The clock keeps running for other pilots while you&apos;re here.</p>
        </Modal>
      )}
    </div>
  );
}
