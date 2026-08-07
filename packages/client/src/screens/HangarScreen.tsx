import { useMemo } from 'react';
import { useStore } from '../store';
import { useLoadoutMath } from '../hooks/useLoadoutMath';
import { Screen } from './_ui/Chrome';
import { Button, Chip, Eyebrow, Hazard, KV, Meter, Plate, Readout } from './_ui/kit';
import { FamilyBadge, MechSilhouette, SlotBadge } from './_ui/mech';

const DESTINATIONS = [
  {
    route: 'play' as const,
    index: 'D1',
    title: 'Deploy',
    blurb: 'Quick match, lobby, or hotseat.',
    primary: true,
  },
  {
    route: 'loadout' as const,
    index: 'D2',
    title: 'Hangar bay',
    blurb: 'Chassis, hardpoints, presets.',
    primary: false,
  },
  {
    route: 'proving' as const,
    index: 'D3',
    title: 'Proving Grounds',
    blurb: 'Eight scenarios, one system each.',
    primary: false,
  },
  {
    route: 'leaderboard' as const,
    index: 'D4',
    title: 'Standings',
    blurb: 'Where you sit against the field.',
    primary: false,
  },
];

export function HangarScreen() {
  const profile = useStore((s) => s.profile);
  const content = useStore((s) => s.content);
  const draft = useStore((s) => s.draftLoadout);
  const activePresetId = useStore((s) => s.activePresetId);
  const go = useStore((s) => s.go);
  const build = useLoadoutMath(draft, content);

  const presetName = useMemo(
    () => profile?.presets.find((p) => p.id === activePresetId)?.name ?? 'Unsaved build',
    [profile, activePresetId],
  );

  if (!profile) return null;

  const s = profile.stats;
  const winRate = s.matchesPlayed ? Math.round((s.wins / s.matchesPlayed) * 100) : 0;
  const accuracy = s.shotsFired ? Math.round((s.directHits / s.shotsFired) * 100) : 0;
  const kd = s.deaths ? (s.kills / s.deaths).toFixed(2) : String(s.kills);
  const xpPct = profile.xpToNext > 0 ? (profile.xp / profile.xpToNext) * 100 : 100;

  return (
    <Screen wide>
      <div className="hangar">
        {/* ---- Pilot dossier -------------------------------------------- */}
        <Plate index="P-01" title="Pilot dossier" className="hangar__pilot">
          <div className="dossier">
            <div className="dossier__lvl">
              <span className="dossier__lvlnum u-mono">{profile.level}</span>
              <span className="dossier__lvllabel u-stencil u-tiny">Pilot level</span>
            </div>
            <div className="u-grow stack stack--sm">
              <h2 className="dossier__name">{profile.displayName}</h2>
              <div className="row" style={{ gap: 'var(--s2)' }}>
                {profile.isGuest ? (
                  <Chip tone="amber">Guest account</Chip>
                ) : (
                  <Chip tone="ok">Verified</Chip>
                )}
                <Chip>{s.matchesPlayed} sorties</Chip>
              </div>
              <div className="dossier__xp">
                <Meter value={xpPct} color="var(--amber)" ticked label="XP to next level" />
                <span className="u-mono u-tiny u-dim">
                  {profile.xp.toLocaleString()} / {profile.xpToNext.toLocaleString()} XP → LVL{' '}
                  {profile.level + 1}
                </span>
              </div>
            </div>
            <div className="dossier__salvage">
              <Readout label="Salvage" value={profile.salvage.toLocaleString()} size="lg" tone="var(--amber)" />
            </div>
          </div>

          {profile.isGuest && (
            <div className="upsell">
              <div className="u-grow">
                <p className="u-stencil u-tiny">Guest progress is tied to this browser</p>
                <p className="u-tiny u-dim">
                  Add an email and password to keep your unlocks, presets and rank.
                </p>
              </div>
              <Button size="sm" variant="primary" onClick={() => go('settings')}>
                Upgrade account
              </Button>
            </div>
          )}
        </Plate>

        {/* ---- Active mech ---------------------------------------------- */}
        <Plate index="A-00" title="Active unit" className="hangar__mech" bracketed>
          <div className="baywrap">
            <div className="bay">
              <div className="bay__floor" aria-hidden="true" />
              <MechSilhouette
                chassis={build.chassis}
                heat={Math.min(95, build.hottestHeat * 3)}
                size={260}
                weapons={build.slots.map((s) => s.weapon)}
                weaponsTable={content?.weapons}
              />
            </div>
            <div className="bay__data stack stack--sm">
              <Eyebrow>{presetName}</Eyebrow>
              <h2 className="bay__name">{build.chassis?.name ?? 'No chassis fitted'}</h2>
              <p className="u-stencil u-tiny u-dim">
                {build.chassis ? `${build.chassis.className} · ${build.weightClass} · ${build.chassis.tons}t` : '—'}
              </p>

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
                {build.slots.length === 0 && (
                  <p className="u-dim u-tiny">Fit a chassis in the hangar bay to begin.</p>
                )}
              </div>

              <div className="row row--wrap" style={{ gap: 'var(--s4)' }}>
                <Readout label="Alpha heat" value={build.alphaHeat} size="sm" />
                <Readout label="Heatsink" value={`${build.chassis?.heatsink ?? 0}/turn`} size="sm" />
                <Readout
                  label="Turns to overload"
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

              <Button variant="ghost" onClick={() => go('loadout')}>
                Open hangar bay
              </Button>
            </div>
          </div>
        </Plate>

        {/* ---- Destinations --------------------------------------------- */}
        <div className="hangar__routes">
          {DESTINATIONS.map((d) => (
            <button
              key={d.route}
              className={`routecard${d.primary ? ' routecard--primary' : ''}`}
              onClick={() => go(d.route)}
            >
              <span className="routecard__index u-mono">{d.index}</span>
              <span className="routecard__title">{d.title}</span>
              <span className="routecard__blurb">{d.blurb}</span>
              <span className="routecard__arrow" aria-hidden="true">
                →
              </span>
              {d.primary && <Hazard live />}
            </button>
          ))}
        </div>

        {/* ---- Career --------------------------------------------------- */}
        <Plate index="C-07" title="Career record" className="hangar__career">
          <div className="statgrid">
            <Readout label="Win rate" value={`${winRate}%`} tone="var(--coolant)" />
            <Readout label="Direct-hit rate" value={`${accuracy}%`} />
            <Readout label="K / D" value={kd} />
            <Readout label="Kills" value={s.kills.toLocaleString()} />
            <Readout label="Damage dealt" value={Math.round(s.damageDealt).toLocaleString()} />
            <Readout label="Shots fired" value={s.shotsFired.toLocaleString()} />
          </div>
          <div className="stack stack--sm" style={{ marginTop: 'var(--s4)' }}>
            <KV k="Matches" v={s.matchesPlayed} />
            <KV k="Wins" v={s.wins} />
            <KV k="Deaths" v={s.deaths} />
            <KV k="Chassis unlocked" v={`${profile.unlocks.chassis.length} / ${Object.keys(content?.chassis ?? {}).length}`} />
            <KV k="Weapons unlocked" v={`${profile.unlocks.weapons.length} / ${Object.keys(content?.weapons ?? {}).length}`} />
          </div>
        </Plate>
      </div>
    </Screen>
  );
}
