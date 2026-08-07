import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { useLoadoutMath } from '../hooks/useLoadoutMath';
import { Screen } from './_ui/Chrome';
import { Banner, Button, Chip, EmptyState, Eyebrow, KV, Modal, Plate, Readout } from './_ui/kit';
import { TextField } from './_ui/fields';
import { FamilyBadge, SlotBadge } from './_ui/mech';
import { HangarMechArt } from './_ui/HangarMechArt';
import type { ChassisDef, WeaponDef } from '@mech/sim';

const STAT_ROWS: [string, (c: ChassisDef) => string][] = [
  ['Armor', (c) => String(c.armor)],
  ['Move', (c) => String(c.moveBudget)],
  ['Heatsink', (c) => `${c.heatsink}/t`],
  ['Jump', (c) => (c.jumpPower > 0 ? String(c.jumpPower) : '—')],
];

/**
 * Neo Foundry loadout — split composition matching the mock:
 * left: mech with modular hardpoints; right: thick-border weapon card grid.
 */
export function LoadoutScreen() {
  const content = useStore((s) => s.content);
  const profile = useStore((s) => s.profile);
  const draft = useStore((s) => s.draftLoadout);
  const activePresetId = useStore((s) => s.activePresetId);
  const presetsDirty = useStore((s) => s.presetsDirty);
  const presetsSaving = useStore((s) => s.presetsSaving);
  const go = useStore((s) => s.go);
  const setChassis = useStore((s) => s.setChassis);
  const equip = useStore((s) => s.equip);
  const loadPreset = useStore((s) => s.loadPreset);
  const savePreset = useStore((s) => s.savePreset);
  const renamePreset = useStore((s) => s.renamePreset);
  const deletePreset = useStore((s) => s.deletePreset);
  const editLoadout = useStore((s) => s.editLoadout);

  const build = useLoadoutMath(draft, content);
  const [selected, setSelected] = useState(0);
  const [saveOpen, setSaveOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [family, setFamily] = useState<'all' | WeaponDef['family']>('all');

  const chassisList = useMemo(() => (content ? Object.values(content.chassis) : []), [content]);
  const unlockedChassis = useMemo(() => new Set(profile?.unlocks.chassis ?? []), [profile]);
  const unlockedWeapons = useMemo(() => new Set(profile?.unlocks.weapons ?? []), [profile]);

  const weaponList = useMemo(() => {
    if (!content) return [];
    const list = Object.values(content.weapons);
    return family === 'all' ? list : list.filter((w) => w.family === family);
  }, [content, family]);

  const presets = profile?.presets ?? [];

  if (!content || !draft) {
    return (
      <Screen title="Hangar bay" onBack={() => go('hangar')}>
        <EmptyState mark="—" title="No chassis fitted">
          Content still loading, or your career has no loadout yet.
        </EmptyState>
      </Screen>
    );
  }

  function isChassisUnlocked(id: string) {
    return unlockedChassis.has(id);
  }
  function isWeaponUnlocked(id: string) {
    return unlockedWeapons.has(id);
  }

  function assignWeapon(weapon: WeaponDef) {
    const slot = build.slots[selected];
    if (!isWeaponUnlocked(weapon.id)) {
      useStore.getState().toast(`${weapon.name} is locked. Level up or complete challenges to requisition it.`, 'error');
      return;
    }
    if (slot && rankOf(weapon.slot) <= rankOf(slot.slot)) {
      equip(selected, weapon.id);
      return;
    }
    const firstFit = build.slots.findIndex((s) => rankOf(weapon.slot) <= rankOf(s.slot));
    if (firstFit >= 0) {
      equip(firstFit, weapon.id);
      setSelected(firstFit);
    } else {
      useStore.getState().toast(`${weapon.name} needs a ${weapon.slot} hardpoint. This chassis has none.`, 'error');
    }
  }

  function openSave() {
    const existing = presets.find((p) => p.id === activePresetId);
    setPresetName(existing?.name ?? '');
    setSaveOpen(true);
  }

  async function commitSave() {
    const name = presetName.trim() || 'Unnamed build';
    if (activePresetId) await renamePreset(activePresetId, name);
    await savePreset(name);
    setSaveOpen(false);
  }

  return (
    <Screen eyebrow="Fabrication bay" title="Loadout" onBack={() => go('hangar')}>
      <div className="nf-loadout">
        <div className="nf-loadout__presets">
          <div className="presetrow">
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                className="presetslot"
                data-active={p.id === activePresetId}
                onClick={() => loadPreset(p.id)}
              >
                <span className="u-stencil u-tiny">{p.name}</span>
                <span className="u-tiny u-dim">{content.chassis[p.loadout.chassisId]?.name ?? '?'}</span>
              </button>
            ))}
            {Array.from({ length: Math.max(0, 8 - presets.length) }).map((_, i) => (
              <button
                key={`empty-${i}`}
                type="button"
                className="presetslot presetslot--empty"
                onClick={() => editLoadout(null)}
              >
                <span className="u-dim u-tiny">Empty bay</span>
              </button>
            ))}
          </div>
          <div className="row row--wrap" style={{ marginTop: 'var(--s3)', gap: 'var(--s2)' }}>
            <Button variant="primary" onClick={openSave} disabled={presetsSaving}>
              {activePresetId ? 'Save changes' : 'Save as new preset'}
            </Button>
            {activePresetId && (
              <Button variant="danger" onClick={() => setConfirmDelete(activePresetId)}>
                Delete preset
              </Button>
            )}
            {presetsDirty && <Chip tone="amber">Unsaved changes</Chip>}
          </div>
        </div>

        {/* Left: mech + hardpoints */}
        <section className="nf-loadout__mech">
          <div className="nf-loadout__chassis-row">
            {chassisList.map((c) => {
              const locked = !isChassisUnlocked(c.id);
              const active = c.id === draft.chassisId;
              return (
                <button
                  key={c.id}
                  type="button"
                  className="nf-chassis-pill"
                  data-active={active}
                  data-locked={locked}
                  disabled={locked}
                  onClick={() => setChassis(c.id)}
                >
                  {c.name}
                </button>
              );
            })}
          </div>

          <div className="nf-loadout__bay">
            <HangarMechArt
              chassis={build.chassis}
              heat={Math.min(95, build.hottestHeat * 3)}
              size={280}
              weapons={build.slots.map((s) => s.weapon)}
              weaponsTable={content?.weapons}
            />
          </div>

          <Eyebrow>{build.chassis?.className ?? '—'}</Eyebrow>
          <h2 className="nf-hangar__unit-name">{build.chassis?.name ?? 'No chassis'}</h2>

          <div className="stack" style={{ marginTop: 'var(--s3)' }}>
            {build.slots.map((slot) => (
              <button
                key={slot.index}
                type="button"
                className="hardpoint-row"
                data-active={selected === slot.index}
                onClick={() => setSelected(slot.index)}
              >
                <SlotBadge size={slot.slot} filled={!!slot.weapon} />
                <span className="u-grow">
                  {slot.weapon ? (
                    <>
                      <span className="hardpoint-row__name">{slot.weapon.name}</span>
                      <FamilyBadge family={slot.weapon.family} />
                    </>
                  ) : (
                    <span className="u-dim u-tiny">Empty — pick a weapon card</span>
                  )}
                </span>
                {slot.weapon && (
                  <span
                    role="button"
                    tabIndex={0}
                    className="linkbtn"
                    onClick={(e) => {
                      e.stopPropagation();
                      equip(slot.index, null);
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && equip(slot.index, null)}
                  >
                    Clear
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="nf-statblock" style={{ marginTop: 'var(--s4)' }}>
            <Readout label="Alpha heat" value={build.alphaHeat} size="sm" tone={build.alphaHeat > 90 ? 'var(--alert)' : undefined} />
            <Readout label="Alpha dmg" value={Math.round(build.alphaDamage)} size="sm" />
            <Readout
              label="Overload"
              value={build.turnsToOverload === Infinity ? '∞' : build.turnsToOverload}
              size="sm"
              tone={build.turnsToOverload <= 4 ? 'var(--alert)' : undefined}
            />
            <Readout label="Ammo" value={build.hasUnlimitedAmmo ? `${build.totalAmmo}+∞` : build.totalAmmo} size="sm" />
          </div>

          {build.notes.length > 0 && (
            <div className="stack stack--sm" style={{ marginTop: 'var(--s3)' }}>
              {build.notes.map((n, i) => (
                <Banner key={i} tone={n.tone === 'bad' ? 'error' : n.tone === 'warn' ? 'warn' : 'info'}>
                  {n.text}
                </Banner>
              ))}
            </div>
          )}

          <table className="dtable" style={{ marginTop: 'var(--s4)' }}>
            <thead>
              <tr>
                <th>Stat</th>
                {chassisList.map((c) => (
                  <th key={c.id} className="u-right">{c.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {STAT_ROWS.map(([label, fn]) => (
                <tr key={label}>
                  <td>{label}</td>
                  {chassisList.map((c) => (
                    <td key={c.id} className="u-right u-mono">{fn(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {/* Right: weapon card grid */}
        <section className="nf-loadout__cards">
          <Plate index="WI" title="Weapon cards" bracketed>
            <div className="seg" role="group" aria-label="Filter by family" style={{ marginBottom: 'var(--s3)' }}>
              {(['all', 'ballistic', 'energy', 'missile', 'utility'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className="seg__opt"
                  aria-pressed={family === f}
                  onClick={() => setFamily(f)}
                >
                  {f}
                </button>
              ))}
            </div>

            <div className="nf-wcard-grid">
              {weaponList.map((w) => {
                const locked = !isWeaponUnlocked(w.id);
                const equipped = draft.hardpoints.includes(w.id);
                const selectedSlot = build.slots[selected];
                const fits = selectedSlot ? rankOf(w.slot) <= rankOf(selectedSlot.slot) : false;
                return (
                  <button
                    key={w.id}
                    type="button"
                    className="nf-wcard"
                    data-locked={locked}
                    data-equipped={equipped}
                    data-fits={fits}
                    onClick={() => assignWeapon(w)}
                  >
                    <div className="nf-wcard__head">
                      <SlotBadge size={w.slot} />
                      <FamilyBadge family={w.family} />
                      {equipped && <Chip tone="ok">On</Chip>}
                      {locked && <Chip tone="bad">Lock</Chip>}
                    </div>
                    <span className="nf-wcard__name">{w.name}</span>
                    <span className="nf-wcard__desc u-tiny u-dim">{w.description}</span>
                    <div className="nf-wcard__stats u-mono">
                      <span><em>DMG</em>{w.damage}</span>
                      <span><em>HEAT</em>{w.heat}°</span>
                      <span><em>AMMO</em>{w.ammo < 0 ? '∞' : w.ammo}</span>
                      <span><em>CYCLE</em>{w.cycleCost}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </Plate>
        </section>
      </div>

      {saveOpen && (
        <Modal
          title="Save preset"
          index="SV"
          onClose={() => setSaveOpen(false)}
          actions={
            <>
              <Button variant="ghost" onClick={() => setSaveOpen(false)}>Cancel</Button>
              <Button variant="primary" onClick={() => void commitSave()} disabled={!presetName.trim()}>
                Save
              </Button>
            </>
          }
        >
          <TextField
            label="Preset name"
            value={presetName}
            maxLength={24}
            autoFocus
            onChange={(e) => setPresetName(e.target.value)}
          />
          <KV k="Bays used" v={`${presets.length} / 8`} />
        </Modal>
      )}

      {confirmDelete && (
        <Modal
          title="Delete preset?"
          index="!"
          tone="alert"
          onClose={() => setConfirmDelete(null)}
          actions={
            <>
              <Button variant="ghost" onClick={() => setConfirmDelete(null)}>Keep it</Button>
              <Button
                variant="danger"
                onClick={() => {
                  void deletePreset(confirmDelete);
                  setConfirmDelete(null);
                }}
              >
                Delete
              </Button>
            </>
          }
        >
          <p>This frees the bay. The build itself isn&apos;t recoverable once deleted.</p>
        </Modal>
      )}
    </Screen>
  );
}

function rankOf(slot: 'S' | 'M' | 'L'): number {
  return { S: 0, M: 1, L: 2 }[slot];
}
