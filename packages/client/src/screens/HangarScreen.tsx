import { useMemo } from 'react';
import { useStore } from '../store';
import { useLoadoutMath } from '../hooks/useLoadoutMath';
import { Screen } from './_ui/Chrome';
import { Button, Chip, Eyebrow, KV, Meter, Plate, Readout } from './_ui/kit';
import { FamilyBadge, SlotBadge } from './_ui/mech';
import { HangarMechArt } from './_ui/HangarMechArt';

/**
 * Neo Foundry hangar — three-column bay matching the concept mock:
 * class list | large bay mech preview | stats / loadout / deploy.
 */
export function HangarScreen() {
  const profile = useStore((s) => s.profile);
  const content = useStore((s) => s.content);
  const draft = useStore((s) => s.draftLoadout);
  const activePresetId = useStore((s) => s.activePresetId);
  const go = useStore((s) => s.go);
  const setChassis = useStore((s) => s.setChassis);
  const build = useLoadoutMath(draft, content);

  const presetName = useMemo(
    () => profile?.presets.find((p) => p.id === activePresetId)?.name ?? 'Unsaved build',
    [profile, activePresetId],
  );

  const chassisList = useMemo(() => (content ? Object.values(content.chassis) : []), [content]);
  const unlocked = useMemo(() => new Set(profile?.unlocks.chassis ?? []), [profile]);

  if (!profile) return null;

  const s = profile.stats;
  const winRate = s.matchesPlayed ? Math.round((s.wins / s.matchesPlayed) * 100) : 0;
  const xpPct = profile.xpToNext > 0 ? (profile.xp / profile.xpToNext) * 100 : 100;

  return (
    <Screen wide>
      <div className="nf-hangar">
        {/* ---- Col 1: class list ---------------------------------------- */}
        <aside className="nf-hangar__classes">
          <Plate index="CL" title="Chassis" tone="sunk">
            <ul className="nf-classlist" role="listbox" aria-label="Chassis class">
              {chassisList.map((c) => {
                const locked = !unlocked.has(c.id);
                const active = draft?.chassisId === c.id;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      className="nf-classlist__item"
                      data-active={active}
                      data-locked={locked}
                      disabled={locked}
                      onClick={() => setChassis(c.id)}
                    >
                      <img
                        className="nf-classlist__thumb"
                        src={`/art/hangar/${c.id}.png`}
                        alt=""
                        width={56}
                        height={56}
                        draggable={false}
                      />
                      <span className="nf-classlist__meta">
                        <span className="nf-classlist__name">{c.name}</span>
                        <span className="nf-classlist__sub u-tiny u-dim">
                          {c.className} · {c.tons}t
                        </span>
                        <span className="nf-classlist__slots">
                          {c.hardpoints.map((h, i) => (
                            <SlotBadge key={i} size={h} />
                          ))}
                        </span>
                      </span>
                      {locked && <Chip tone="bad">Locked</Chip>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </Plate>

          <Plate index="P-01" title="Pilot" className="nf-hangar__pilot">
            <div className="nf-pilot-mini">
              <span className="nf-pilot-mini__lvl u-mono">{profile.level}</span>
              <div className="u-grow">
                <p className="nf-pilot-mini__name">{profile.displayName}</p>
                <Meter value={xpPct} color="var(--amber)" ticked label="XP to next level" />
              </div>
              <Readout label="Salvage" value={profile.salvage.toLocaleString()} size="sm" tone="var(--amber)" />
            </div>
          </Plate>
        </aside>

        {/* ---- Col 2: bay preview --------------------------------------- */}
        <section className="nf-hangar__bay" aria-label="Hangar bay">
          <div className="nf-bay">
            <div className="nf-bay__frame" aria-hidden="true" />
            <div className="nf-bay__label u-stencil">BAY 01 · {presetName}</div>
            <div className="nf-bay__mech">
              <HangarMechArt
                chassis={build.chassis}
                heat={Math.min(95, build.hottestHeat * 3)}
                size={340}
                weapons={build.slots.map((s) => s.weapon)}
                weaponsTable={content?.weapons}
              />
            </div>
            <div className="nf-bay__callouts" aria-hidden="true">
              {build.slots.slice(0, 4).map((slot, i) => (
                <div
                  key={slot.index}
                  className={`nf-callout nf-callout--${i % 2 === 0 ? 'left' : 'right'}`}
                  style={{ top: `${18 + i * 18}%` }}
                >
                  <span className="nf-callout__line" />
                  <span className="nf-callout__plate">
                    <span className="u-mono u-tiny">HP-{slot.index + 1}</span>
                    <span className="nf-callout__name">
                      {slot.weapon?.name ?? 'EMPTY'}
                    </span>
                  </span>
                </div>
              ))}
            </div>
            <div className="nf-bay__floor-hazard" aria-hidden="true" />
          </div>
        </section>

        {/* ---- Col 3: stats / loadout ----------------------------------- */}
        <aside className="nf-hangar__stats">
          <Plate index="A-00" title="Active unit" bracketed>
            <Eyebrow>{presetName}</Eyebrow>
            <h2 className="nf-hangar__unit-name">{build.chassis?.name ?? 'No chassis fitted'}</h2>
            <p className="u-stencil u-tiny u-dim">
              {build.chassis
                ? `${build.chassis.className} · ${build.weightClass} · ${build.chassis.tons}t`
                : '—'}
            </p>

            <div className="nf-statblock">
              <Readout label="Armor" value={build.chassis?.armor ?? '—'} size="sm" />
              <Readout label="Move" value={build.chassis?.moveBudget ?? '—'} size="sm" />
              <Readout label="Heatsink" value={`${build.chassis?.heatsink ?? 0}/t`} size="sm" />
              <Readout label="Alpha heat" value={build.alphaHeat} size="sm" />
              <Readout
                label="Overload"
                value={build.turnsToOverload === Infinity ? '∞' : build.turnsToOverload}
                size="sm"
                tone={build.turnsToOverload <= 4 ? 'var(--alert)' : undefined}
              />
              <Readout
                label="Ammo"
                value={build.hasUnlimitedAmmo ? `${build.totalAmmo}+∞` : build.totalAmmo}
                size="sm"
              />
            </div>

            <div className="hardpoint-strip">
              {build.slots.map((slot) => (
                <div key={slot.index} className="hardpoint-strip__item">
                  <SlotBadge size={slot.slot} filled={!!slot.weapon} />
                  {slot.weapon ? (
                    <span className="u-grow">
                      <span className="hardpoint-strip__name">{slot.weapon.name}</span>
                      <FamilyBadge family={slot.weapon.family} />
                    </span>
                  ) : (
                    <span className="u-grow u-dim u-tiny">Empty</span>
                  )}
                </div>
              ))}
            </div>

            <div className="nf-hangar__actions">
              <Button variant="primary" size="lg" className="nf-slab nf-slab--inline nf-slab--deploy" onClick={() => go('play')}>
                DEPLOY
              </Button>
              <Button variant="ghost" size="lg" className="nf-slab nf-slab--ghost" onClick={() => go('loadout')}>
                LOADOUT
              </Button>
            </div>
          </Plate>

          <Plate index="C-07" title="Career" tone="flat">
            <div className="nf-career-mini">
              <KV k="Win rate" v={`${winRate}%`} />
              <KV k="Sorties" v={s.matchesPlayed} />
              <KV k="Kills" v={s.kills} />
              <KV
                k="Chassis"
                v={`${profile.unlocks.chassis.length}/${Object.keys(content?.chassis ?? {}).length}`}
              />
            </div>
            <div className="row row--wrap" style={{ marginTop: 'var(--s3)', gap: 'var(--s2)' }}>
              <Button size="sm" variant="ghost" onClick={() => go('proving')}>
                Proving Grounds
              </Button>
              <Button size="sm" variant="ghost" onClick={() => go('leaderboard')}>
                Standings
              </Button>
            </div>
          </Plate>
        </aside>
      </div>
    </Screen>
  );
}
