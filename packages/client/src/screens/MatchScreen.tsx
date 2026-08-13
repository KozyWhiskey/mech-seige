import { useEffect, useRef, useState } from 'react';
import { fixed, JUMP_COST, moveCostPerTick, TICKS_PER_SECOND } from '@mech/sim';
import type { MechId, MechSection } from '@mech/sim';
import { isLocalTurn, useStore } from '../store';
import { Button, Modal } from './_ui/kit';
import { NFButton } from './_ui/foundry';
import { teamColor } from './_ui/mech';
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

/**
 * Armour rows in the order the battle-tiny ref stacks them: what shoots, what
 * kills you, what carries you.
 */
const SECTION_ROWS: [MechSection, string][] = [
  ['arms', 'Arm'],
  ['torso', 'Core'],
  ['legs', 'Leg'],
];

/** Heat colour band — mirrors GDD 4.3 so the HUD and the hull agree. */
function heatTone(heat: number): 'heat' | 'hot' | 'crit' {
  if (heat >= 85) return 'crit';
  if (heat >= 60) return 'hot';
  return 'heat';
}

/**
 * A labelled row of ten discrete cells. The refs never draw a continuous bar —
 * every meter is cells, which is also what makes a one-cell change legible at
 * a glance mid-turn.
 */
function Cells({
  label,
  value,
  max,
  tone,
  readout,
}: {
  label: string;
  value: number;
  max: number;
  tone?: 'heat' | 'hot' | 'crit' | 'shield';
  readout?: string;
}) {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  // Round up so a mech on its last sliver of armour still shows one lit cell
  // rather than reading as already dead.
  const on = value > 0 ? Math.max(1, Math.round(pct * 10)) : 0;
  return (
    <div className="hud2__meter">
      <div className="hud2__meterhead">
        <span>{label}</span>
        <span>{readout ?? Math.round(value)}</span>
      </div>
      <div className="hud2__cells" data-tone={tone}>
        {Array.from({ length: 10 }, (_, i) => (
          <span key={i} className="hud2__cell" data-on={i < on} />
        ))}
      </div>
    </div>
  );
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
  const selectedWeaponId = active?.loadout.hardpoints[aim.hardpointIndex] ?? null;
  const selectedWeapon = selectedWeaponId && content ? content.weapons[selectedWeaponId] : null;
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

      {/* The turn queue, wind banner and timer that used to sit across the top
          have moved into the rail's TURN panel and the bottom wind strip,
          matching the battle-tiny ref — the top of the frame is sky, and
          anything floating there competes with the arc of the shot. */}

      {/* ---- bottom strip: wind + power scale ---------------------------- */}
      <div className="hud2__bottom">
        <div
          className="hud2__wind"
          title={`Wind ${fixed.toFloat(matchState.wind.strength).toFixed(1)}, blowing ${
            matchState.wind.direction === 1 ? 'right' : 'left'
          }`}
        >
          <span className="hud2__label" style={{ margin: 0 }}>
            Wind
          </span>
          <b>{fixed.toFloat(matchState.wind.strength).toFixed(1)}</b>
          <i aria-hidden="true">{matchState.wind.direction === 1 ? '»' : '«'}</i>
        </div>
        <div className="hud2__scale">
          <span className="hud2__label" style={{ margin: 0 }}>
            Turn {matchState.round}
          </span>
          <span className="hud2__scaletrack" aria-hidden="true">
            <span className="hud2__scaleline" />
            {[0, 25, 50, 75, 100].map((t) => (
              <span key={t}>
                <span className="hud2__scaletick" style={{ left: `${t}%` }} />
                <span className="hud2__scalenum" style={{ left: `${t}%` }}>
                  {t}
                </span>
              </span>
            ))}
            <span className="hud2__scalepip" style={{ left: `${Math.round(aim.power)}%` }} />
          </span>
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
        <div className="hud2">
          {/* ---- TURN ---------------------------------------------------- */}
          <div className="hud2__panel">
            <div className="hud2__inner">
              <div className="hud2__turn">
                <b>Turn {String(matchState.round).padStart(2, '0')}</b>
                <span className="hud2__clock" data-urgent={urgent}>
                  {remaining}s
                </span>
              </div>
            </div>
          </div>

          {/* ---- UNIT ---------------------------------------------------- */}
          <div className="hud2__panel">
            <div className="hud2__inner">
              <span className="hud2__label">Unit</span>
              <span className="hud2__value">{active.name}</span>

              <Cells label="Heat" value={active.heat} max={100} tone={heatTone(active.heat)} />
              {SECTION_ROWS.map(([key, label]) => {
                const sec = active.sections[key];
                return (
                  <Cells
                    key={key}
                    label={label}
                    value={sec.hp}
                    max={sec.maxHp}
                    readout={sec.destroyed ? 'OUT' : `${sec.hp}/${sec.maxHp}`}
                  />
                );
              })}
              {active.shield > 0 && (
                <Cells
                  label={`Shield · ${active.shieldTurns}t`}
                  value={active.shield}
                  max={active.shield}
                  tone="shield"
                />
              )}
              <Cells
                label="Move"
                value={Math.max(0, active.moveRemaining - moveUsed)}
                max={chassis?.moveBudget ?? 100}
                tone="shield"
                readout={`${Math.max(0, Math.round(active.moveRemaining - moveUsed))}${aim.jump ? ' ·J' : ''}`}
              />

              <span
                className="hud2__chip"
                data-tone={!active.alive ? 'bad' : turnPhase === 'yours' ? 'ok' : 'amber'}
              >
                {!active.alive
                  ? 'Down'
                  : turnPhase === 'yours'
                    ? 'Your turn'
                    : turnPhase === 'resolving'
                      ? commandInFlight && !animating
                        ? 'Submitting'
                        : 'Resolving'
                      : 'Enemy turn'}
              </span>

              {/* Roster — click a row to pin that mech's detail below. */}
              <div className="hud2__roster" role="list" aria-label="Mech status">
                {matchState.mechs.map((m) => {
                  const core = m.sections.torso;
                  const pct = core.maxHp > 0 ? (core.hp / core.maxHp) * 100 : 0;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="listitem"
                      className="hud2__unit"
                      data-active={m.id === matchState.activeMechId}
                      data-dead={!m.alive}
                      onClick={() => inspectMech(m.id)}
                      title={`${m.name} — core ${core.hp}/${core.maxHp}, heat ${Math.round(m.heat)}`}
                    >
                      <span className="hud2__dot" style={{ background: teamColor(m.team) }} />
                      <span className="hud2__unitname">
                        {m.name}
                        {localMechIds.includes(m.id) ? ' *' : ''}
                      </span>
                      <span className="hud2__unitbar">
                        <i style={{ width: `${pct}%`, background: 'var(--amber-hi)' }} />
                      </span>
                      <span className="hud2__unithp">{m.alive ? core.hp : '—'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* ---- Pinned contact (only when it is not the active mech) ----- */}
          {inspected && inspected.id !== active.id && (
            <div className="hud2__panel">
              <div className="hud2__inner">
                <span className="hud2__label">Contact</span>
                <span className="hud2__value hud2__value--dim">{inspected.name}</span>
                <div className="hud2__rows">
                  <div className="hud2__row">
                    <span>Frame</span>
                    <span>
                      {inspected.alive ? inspectedChassis?.className ?? 'Mech' : 'Destroyed'}
                    </span>
                  </div>
                  <div className="hud2__row">
                    <span>Heat</span>
                    <span>{Math.round(inspected.heat)}</span>
                  </div>
                  {inspected.loadout.hardpoints.map((wid, i) => {
                    const w = wid && content ? content.weapons[wid] : null;
                    if (!w) return null;
                    const ammo = inspected.ammo[i];
                    return (
                      <div key={i} className="hud2__row">
                        <span>{w.name}</span>
                        <span>{ammo === -1 ? '∞' : ammo}</span>
                      </div>
                    );
                  })}
                </div>
                <button type="button" className="linkbtn u-tiny" onClick={() => inspectMech(null)}>
                  Close
                </button>
              </div>
            </div>
          )}

          {/* ---- WEAPON --------------------------------------------------- */}
          <div className="hud2__panel">
            <div className="hud2__inner">
              <span className="hud2__label">Weapon</span>
              <span className="hud2__value">{selectedWeapon?.name ?? 'None'}</span>
              {selectedWeapon && (
                <div className="hud2__rows">
                  <div className="hud2__row">
                    <span>Dmg</span>
                    <span>{selectedWeapon.damage}</span>
                  </div>
                  <div className="hud2__row">
                    <span>Heat</span>
                    <span>{selectedWeapon.heat}</span>
                  </div>
                  <div className="hud2__row">
                    <span>Ammo</span>
                    <span>{selectedAmmo === -1 ? '∞' : selectedAmmo}</span>
                  </div>
                  <div className="hud2__row">
                    <span>Cycle</span>
                    <span>{selectedWeapon.cycleCost}</span>
                  </div>
                </div>
              )}

              <div className="hud2__weapons" role="listbox" aria-label="Hardpoints">
                {active.loadout.hardpoints.map((weaponId, i) => {
                  const weapon = weaponId && content ? content.weapons[weaponId] : null;
                  const ammo = active.ammo[i];
                  const dry = !!weapon && ammo === 0;
                  const offline = active.sections.arms.destroyed;
                  return (
                    <button
                      key={i}
                      type="button"
                      role="option"
                      aria-selected={aim.hardpointIndex === i}
                      className="hud2__weapon"
                      data-active={aim.hardpointIndex === i}
                      disabled={!weapon || dry || offline || !canAct}
                      onClick={() => selectHardpoint(i)}
                    >
                      <span>{i + 1}</span>
                      <span className="hud2__weaponname">{weapon?.name ?? 'Empty'}</span>
                      <span className="hud2__weaponmeta">
                        {weapon ? `${weapon.heat}° · ${ammo < 0 ? '∞' : ammo}` : '—'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* ---- FIRE ------------------------------------------------------ */}
          <div className="hud2__panel">
            <div className="hud2__inner">
              <span className="hud2__label">Fire</span>
              <button
                type="button"
                className="hud2__fire"
                onClick={fire}
                disabled={!canFire}
                title={
                  armsOffline
                    ? 'Hardpoint offline — arms destroyed'
                    : selectedAmmo === 0
                      ? 'Out of ammo — switch hardpoint or pass'
                      : `Fire (${keyLabel(settings.binds.fire)})`
                }
              >
                {canFire ? 'Fire' : 'Held'}
              </button>
              <div className="hud2__acts">
                <NFButton
                  variant={aim.jump ? 'amber' : 'dark'}
                  onClick={() => setAim({ jump: !aim.jump })}
                  disabled={!canAct || !chassis?.jumpPower || active.sections.legs.destroyed}
                  title={
                    !chassis?.jumpPower
                      ? `${chassis?.className ?? 'This chassis'} has no jump jets`
                      : active.sections.legs.destroyed
                        ? 'Jump jets are offline with destroyed legs'
                        : `Jump jets — ${JUMP_COST} charge`
                  }
                >
                  {aim.jump ? 'Armed' : 'Jump'}
                </NFButton>
                <NFButton
                  variant="dark"
                  onClick={() => setAim({ toggleDeploy: !aim.toggleDeploy })}
                  disabled={!chassis?.canDeploy || !!active?.deployed}
                >
                  {active?.deployed ? 'Set' : aim.toggleDeploy ? 'Confirm' : 'Deploy'}
                </NFButton>
                <NFButton variant="dark" onClick={passTurn} disabled={!canAct}>
                  Pass
                </NFButton>
              </div>
            </div>
          </div>

          {/* ---- DATA ------------------------------------------------------ */}
          <div className="hud2__panel">
            <div className="hud2__inner">
              <span className="hud2__label">Data</span>
              <div className="hud2__rows">
                <div className="hud2__row hud2__row--amber">
                  <span>Angle</span>
                  <span>{Math.round(aim.angleDeg)}°</span>
                </div>
                <div className="hud2__row hud2__row--amber">
                  <span>Power</span>
                  <span>{Math.round(aim.power)}%</span>
                </div>
                <div className="hud2__row">
                  <span>Wind</span>
                  <span>
                    {matchState.wind.direction === 1 ? '→' : '←'}{' '}
                    {fixed.toFloat(matchState.wind.strength).toFixed(1)}
                  </span>
                </div>
                <div className="hud2__row">
                  <span>Gravity</span>
                  <span>{fixed.toFloat(matchState.gravity).toFixed(3)}</span>
                </div>
                {lastShot && (
                  <div className="hud2__row">
                    <span>Last shot</span>
                    <span>
                      {Math.round(lastShot.angleDeg)}° · {Math.round(lastShot.power)}%
                    </span>
                  </div>
                )}
                {aim.moves.length > 0 && (
                  <div className="hud2__row">
                    <span>Move</span>
                    <span>Queued{aim.jump ? ' · jets' : ''}</span>
                  </div>
                )}
              </div>
              <div className="hud2__acts">
                <NFButton variant="dark" onClick={skipAnimation} disabled={!animating}>
                  Skip {settings.animationSpeed}×
                </NFButton>
                <NFButton variant="dark" onClick={() => setPaused(true)}>
                  Pause
                </NFButton>
              </div>
            </div>
          </div>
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
