import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { useLoadoutMath } from '../hooks/useLoadoutMath';
import { Screen } from './_ui/Chrome';
import { Banner, Button, Chip, EmptyState, Eyebrow, KV, Modal, Plate, Readout } from './_ui/kit';
import { TextField } from './_ui/fields';
import { FamilyBadge, MechSilhouette, SlotBadge } from './_ui/mech';
import type { ChassisDef, WeaponDef } from '@mech/sim';

const STAT_ROWS: [string, (c: ChassisDef) => string][] = [
  ['Armor', (c) => String(c.armor)],
  ['Move budget', (c) => String(c.moveBudget)],
  ['Heatsink', (c) => `${c.heatsink}/turn`],
  ['Max slope', (c) => `${c.maxSlopeDegrees}°`],
  ['Jump power', (c) => (c.jumpPower > 0 ? String(c.jumpPower) : '—')],
  ['Deploy stance', (c) => (c.canDeploy ? `+${Math.round(c.deployDamageBonus * 100)}% dmg` : '—')],
];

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
  const unlockedChassis = useMemo(() => {
    const set = new Set(profile?.unlocks.chassis ?? []);
    return set;
  }, [profile]);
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
    <Screen eyebrow="Fabrication bay" title="Hangar bay" onBack={() => go('hangar')}>
      <div className="loadout">
        {/* ---- Presets ------------------------------------------------- */}
        <Plate index="PB" title="Preset bays" className="loadout__presets">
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
          <div className="row row--wrap" style={{ marginTop: 'var(--s3)' }}>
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
        </Plate>

        {/* ---- Chassis comparison --------------------------------------- */}
        <Plate index="CH" title="Chassis" className="loadout__chassis">
          <div className="chassis-compare">
            {chassisList.map((c) => {
              const locked = !isChassisUnlocked(c.id);
              const active = c.id === draft.chassisId;
              return (
                <button
                  key={c.id}
                  type="button"
                  className="chassis-col"
                  data-active={active}
                  data-locked={locked}
                  disabled={locked}
                  onClick={() => setChassis(c.id)}
                >
                  <MechSilhouette chassis={c} size={96} heat={0} weaponsTable={content?.weapons} />
                  <span className="u-stencil">{c.name}</span>
                  <span className="u-tiny u-dim">{c.className} · {c.tons}t</span>
                  <div className="row" style={{ gap: 4, justifyContent: 'center' }}>
                    {c.hardpoints.map((h, i) => (
                      <SlotBadge key={i} size={h} />
                    ))}
                  </div>
                  {locked && <Chip tone="bad">Locked</Chip>}
                </button>
              );
            })}
          </div>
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
        </Plate>

        {/* ---- Hardpoints + summary -------------------------------------- */}
        <Plate index="HP" title="Hardpoints" className="loadout__bay" bracketed>
          <div className="baywrap">
            <div className="bay">
              <div className="bay__floor" aria-hidden="true" />
              <MechSilhouette
                chassis={build.chassis}
                heat={Math.min(95, build.hottestHeat * 3)}
                size={220}
                weapons={build.slots.map((s) => s.weapon)}
                weaponsTable={content?.weapons}
              />
            </div>
            <div className="stack u-grow">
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
                      <span className="u-dim u-tiny">Empty — pick a weapon below</span>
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
          </div>

          <div className="rule" style={{ margin: 'var(--s4) 0' }} />

          <div className="statgrid">
            <Readout label="Alpha strike heat" value={build.alphaHeat} tone={build.alphaHeat > 90 ? 'var(--alert)' : undefined} />
            <Readout label="Hottest weapon" value={build.hottestHeat} />
            <Readout
              label="Turns to overload"
              value={build.turnsToOverload === Infinity ? '∞' : build.turnsToOverload}
              tone={build.turnsToOverload <= 4 ? 'var(--alert)' : undefined}
            />
            <Readout label="Alpha damage" value={Math.round(build.alphaDamage)} />
            <Readout label="Total ammo" value={build.hasUnlimitedAmmo ? `${build.totalAmmo}+∞` : build.totalAmmo} />
            <Readout label="Weight class" value={build.weightClass} />
          </div>

          {build.notes.length > 0 && (
            <div className="stack stack--sm" style={{ marginTop: 'var(--s4)' }}>
              {build.notes.map((n, i) => (
                <Banner key={i} tone={n.tone === 'bad' ? 'error' : n.tone === 'warn' ? 'warn' : 'info'}>
                  {n.text}
                </Banner>
              ))}
            </div>
          )}
        </Plate>

        {/* ---- Weapon inventory ------------------------------------------ */}
        <Plate index="WI" title="Weapon inventory" className="loadout__inventory">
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
          <div className="weapon-list__head" aria-hidden="true">
            <span className="weapon-row__stats weapon-row__stats--head">
              <span>DMG</span>
              <span>HEAT</span>
              <span>AMMO</span>
              <span>CYCLE</span>
            </span>
          </div>
          <div className="weapon-list u-scroll">
            {weaponList.map((w) => {
              const locked = !isWeaponUnlocked(w.id);
              const equipped = draft.hardpoints.includes(w.id);
              return (
                <button
                  key={w.id}
                  type="button"
                  className="weapon-row"
                  data-locked={locked}
                  data-equipped={equipped}
                  onClick={() => assignWeapon(w)}
                >
                  <SlotBadge size={w.slot} />
                  <span className="u-grow stack stack--sm" style={{ gap: 2 }}>
                    <span className="row" style={{ gap: 8 }}>
                      <span className="weapon-row__name">{w.name}</span>
                      <FamilyBadge family={w.family} />
                      {locked && <Chip tone="bad">Locked</Chip>}
                      {equipped && <Chip tone="ok">Equipped</Chip>}
                    </span>
                    <span className="u-tiny u-dim">{w.description}</span>
                  </span>
                  <span className="weapon-row__stats u-mono u-tiny">
                    <span title="Damage">{w.damage}</span>
                    <span title="Heat">{w.heat}°</span>
                    <span title="Ammo">{w.ammo < 0 ? '∞' : w.ammo}</span>
                    <span title="Cycle cost">{w.cycleCost}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </Plate>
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
