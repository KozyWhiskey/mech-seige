import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { useLoadoutMath } from '../hooks/useLoadoutMath';
import { useSeededDraft } from '../hooks/useSeededDraft';
import { Button, KV, Meter, Modal, Readout } from './_ui/kit';
import { NFButton, NFChip, NFPanel, NFStat } from './_ui/foundry';
import { bayArt, chassisThumb, weaponArt } from './_ui/art';

/** The four hardpoint roles the hangar ref labels its callouts with. */
const SLOT_KIND = ['PRIMARY', 'TURRET', 'UTILITY', 'MOBILITY'] as const;

export function HangarScreen() {
  const profile = useStore((s) => s.profile);
  const content = useStore((s) => s.content);
  const draft = useStore((s) => s.draftLoadout);
  const go = useStore((s) => s.go);
  const setChassis = useStore((s) => s.setChassis);
  const build = useLoadoutMath(draft, content);
  const [dossierOpen, setDossierOpen] = useState(false);

  const chassisList = useMemo(
    () => (content ? Object.values(content.chassis) : []),
    [content],
  );
  const unlocked = useMemo(
    () => new Set(profile?.unlocks.chassis ?? []),
    [profile],
  );

  // The hangar is a bay with a mech standing in it — a fresh pilot would
  // otherwise land in an empty room.
  useSeededDraft();

  if (!profile) return null;

  const c = build.chassis;
  const s = profile.stats;
  const winRate = s.matchesPlayed ? Math.round((s.wins / s.matchesPlayed) * 100) : 0;
  const accuracy = s.shotsFired ? Math.round((s.directHits / s.shotsFired) * 100) : 0;
  const kd = s.deaths ? (s.kills / s.deaths).toFixed(2) : String(s.kills);
  const xpPct = profile.xpToNext > 0 ? (profile.xp / profile.xpToNext) * 100 : 100;

  const overheats = build.turnsToOverload <= 4;

  return (
    <div className="hangar2" id="main">
      {/* ---- Top bar ------------------------------------------------------ */}
      <div className="hangar2__top">
        <div className="hangar2__brand">
          <span className="hangar2__brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="currentColor">
              <path d="M16 1 3 8v9c0 7 5.6 12 13 14 7.4-2 13-7 13-14V8Z" opacity=".28" />
              <path d="M16 4 6 9.5V17c0 5.4 4.2 9.4 10 11.2 5.8-1.8 10-5.8 10-11.2V9.5Zm0 5 6 3.3V17c0 3-2.3 5.5-6 6.8-3.7-1.3-6-3.8-6-6.8v-4.7Z" />
            </svg>
          </span>
          <span>
            <span className="hangar2__brand-name">Mech Siege</span>
            <span className="hangar2__brand-sub">Neo Foundry</span>
          </span>
        </div>

        <span className="hangar2__topspacer" />

        <div className="hangar2__purse">
          <span className="hangar2__coin">
            <span className="nf-label">SLV</span>
            <b>{profile.salvage.toLocaleString()}</b>
          </span>
          <span className="hangar2__coin">
            <span className="nf-label">LVL</span>
            <b>{profile.level}</b>
          </span>
          <NFButton variant="dark" onClick={() => setDossierOpen(true)}>
            Dossier
          </NFButton>
          <NFButton variant="dark" onClick={() => go('settings')}>
            Settings
          </NFButton>
        </div>
      </div>

      {/* ---- Left rail: chassis select + class brief ---------------------- */}
      <div className="hangar2__left">
        <NFPanel title="Chassis select" flush ticks>
          <div className="hangar2__chassis">
            {chassisList.map((ch) => {
              const locked = !unlocked.has(ch.id);
              return (
                <button
                  key={ch.id}
                  type="button"
                  className="nf-row"
                  data-active={ch.id === draft?.chassisId}
                  disabled={locked}
                  onClick={() => setChassis(ch.id)}
                >
                  <img className="nf-row__icon" src={chassisThumb(ch.id)} alt="" />
                  <span className="nf-fill">
                    <span className="nf-row__name">{ch.className}</span>
                    <span className="nf-row__sub">
                      {locked ? 'Locked' : `${ch.name} · ${ch.tons}t`}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </NFPanel>

        <NFPanel className="nf-fill" ticks>
          <div className="hangar2__classname">{c?.className ?? '—'}</div>
          <div className="hangar2__classsub">
            {c ? `${c.name} · ${build.weightClass} frame` : 'No chassis fitted'}
          </div>
          <ul className="hangar2__traits">
            <li>{c ? `${c.armor} armour · ${c.tons} tons` : 'Select a chassis'}</li>
            <li>{c ? `${c.moveBudget} move budget` : '—'}</li>
            <li>{c ? `${c.heatsink}/turn heatsink` : '—'}</li>
            <li>{c?.jumpPower ? `Jump ${c.jumpPower}` : 'No jump jets'}</li>
          </ul>
          <div className="hangar2__glyphs">
            {(c?.hardpoints ?? []).map((h, i) => (
              <span key={i} className="hangar2__glyph nf-num">
                {h}
              </span>
            ))}
          </div>
          {c && <p className="hangar2__brief">{c.description}</p>}
        </NFPanel>
      </div>

      {/* ---- Bay -----------------------------------------------------------
          No live hardpoint callouts are drawn over the bay art. The refs were
          painted as finished screens, so `bay-*.png` already has the concept's
          own TURRET / UTILITY / PRIMARY / MOBILITY chips baked into the
          pixels, and a second set of real ones lands beside them at doubled
          labels — the art is `object-fit: cover`, so there is no scale at
          which live chips reliably register with the painted ones.

          The right-hand LOADOUT panel is the interactive hardpoint UI instead
          (the ref has that panel too). Once final art ships a chip-free bay
          render, the callouts can move back onto the mech. */}
      <div className="hangar2__bay">
        <img className="hangar2__bayart" src={bayArt(c?.id)} alt={`${c?.className ?? 'Empty'} bay`} />
        <span className="hangar2__baytag">
          Bay-0{Math.max(1, chassisList.findIndex((x) => x.id === c?.id) + 1)}
        </span>
      </div>

      {/* ---- Right rail: frame stats + loadout ---------------------------- */}
      <div className="hangar2__right">
        <NFPanel title="Frame stats" flush ticks>
          <NFStat k="Armour" v={c?.armor ?? '—'} />
          <NFStat k="Heatsink" v={c ? `${c.heatsink}/turn` : '—'} />
          <NFStat k="Alpha heat" v={build.alphaHeat} tone={build.alphaHeat > 90 ? 'alert' : undefined} />
          <NFStat
            k="Turns to overload"
            v={build.turnsToOverload === Infinity ? '∞' : build.turnsToOverload}
            tone={overheats ? 'alert' : undefined}
          />
          <NFStat k="Alpha damage" v={Math.round(build.alphaDamage)} />
          <NFStat k="Move budget" v={c?.moveBudget ?? '—'} />
          <NFStat k="Max slope" v={c ? `${c.maxSlopeDegrees}°` : '—'} />
          {/* The ref shows a MASS / limit row in red. Mech Siege has no
              tonnage budget — hardpoints are the constraint — so this slot
              carries the real one: how many are still empty. */}
          <NFStat
            k="Hardpoints"
            v={c ? `${build.slots.length - build.emptySlots} / ${build.slots.length}` : '—'}
            tone={build.emptySlots > 0 ? 'alert' : undefined}
          />
        </NFPanel>

        <NFPanel title="Loadout" flush ticks className="nf-fill">
          <div className="hangar2__slots">
            {build.slots.map((slot, i) => (
              <button
                key={slot.index}
                type="button"
                className="hangar2__slot"
                onClick={() => go('loadout')}
              >
                <span>
                  <span className="hangar2__slot-kind">{SLOT_KIND[i] ?? `HP-${i + 1}`}</span>
                  <span className="hangar2__slot-name">
                    {slot.weapon?.name ?? 'Empty'}
                  </span>
                  <span className="hangar2__slot-sub">
                    {slot.weapon ? slot.weapon.family : `${slot.slot} hardpoint`}
                  </span>
                </span>
                {slot.weapon ? (
                  <img src={weaponArt(slot.weapon.id)} alt="" />
                ) : (
                  <span className="hangar2__slot-empty">+</span>
                )}
              </button>
            ))}
            {build.slots.length === 0 && (
              <p className="nf-label" style={{ padding: 'var(--s4)' }}>
                Fit a chassis to open its hardpoints.
              </p>
            )}
          </div>
        </NFPanel>
      </div>

      {/* ---- Action bar ---------------------------------------------------- */}
      <div className="hangar2__foot">
        <NFButton variant="dark" onClick={() => go('play')}>
          « Back
        </NFButton>

        <div className="hangar2__footmid">
          <NFButton onClick={() => go('loadout')}>Refit</NFButton>
          <NFButton onClick={() => go('proving')}>Proving grounds</NFButton>
          <NFButton onClick={() => go('leaderboard')}>Standings</NFButton>
        </div>

        <div className="hangar2__deploy">
          <NFButton variant="amber" size="lg" block onClick={() => go('play')}>
            Deploy ▶
          </NFButton>
          {overheats && (
            <span className="hangar2__warn">⚠ Overload in {build.turnsToOverload} turns</span>
          )}
        </div>
      </div>

      {/* ---- Dossier ------------------------------------------------------- */}
      {dossierOpen && (
        <Modal
          title="Pilot dossier"
          index="P-01"
          onClose={() => setDossierOpen(false)}
          actions={
            <Button variant="ghost" onClick={() => setDossierOpen(false)}>
              Close
            </Button>
          }
        >
          <div className="row" style={{ gap: 'var(--s3)', alignItems: 'center' }}>
            <h3 className="nf-head" style={{ fontSize: 'var(--t-xl)' }}>
              {profile.displayName}
            </h3>
            <NFChip tone={profile.isGuest ? 'amber' : undefined}>
              {profile.isGuest ? 'Guest account' : 'Verified'}
            </NFChip>
            <NFChip>{s.matchesPlayed} sorties</NFChip>
          </div>

          <Meter value={xpPct} color="var(--foundry)" ticked label="XP to next level" />
          <span className="u-mono u-tiny u-dim">
            {profile.xp.toLocaleString()} / {profile.xpToNext.toLocaleString()} XP → LVL{' '}
            {profile.level + 1}
          </span>

          {profile.isGuest && (
            <div className="upsell">
              <div className="u-grow">
                <p className="u-stencil u-tiny">Guest progress is tied to this browser</p>
                <p className="u-tiny u-dim">
                  Add an email and password to keep your unlocks, presets and rank.
                </p>
              </div>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setDossierOpen(false);
                  go('settings');
                }}
              >
                Upgrade account
              </Button>
            </div>
          )}

          <div className="statgrid">
            <Readout label="Win rate" value={`${winRate}%`} tone="var(--coolant)" />
            <Readout label="Direct-hit rate" value={`${accuracy}%`} />
            <Readout label="K / D" value={kd} />
            <Readout label="Kills" value={s.kills.toLocaleString()} />
            <Readout label="Damage dealt" value={Math.round(s.damageDealt).toLocaleString()} />
            <Readout label="Shots fired" value={s.shotsFired.toLocaleString()} />
          </div>

          <div className="stack stack--sm">
            <KV k="Matches" v={s.matchesPlayed} />
            <KV k="Wins" v={s.wins} />
            <KV k="Deaths" v={s.deaths} />
            <KV
              k="Chassis unlocked"
              v={`${profile.unlocks.chassis.length} / ${Object.keys(content?.chassis ?? {}).length}`}
            />
            <KV
              k="Weapons unlocked"
              v={`${profile.unlocks.weapons.length} / ${Object.keys(content?.weapons ?? {}).length}`}
            />
          </div>
        </Modal>
      )}
    </div>
  );
}
