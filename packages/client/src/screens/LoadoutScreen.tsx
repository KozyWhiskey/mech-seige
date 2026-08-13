import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { useLoadoutMath } from '../hooks/useLoadoutMath';
import { useSeededDraft } from '../hooks/useSeededDraft';
import { Banner, Button, KV, Modal } from './_ui/kit';
import { NFButton, NFChip, NFPanel, NFSegs, NFStat } from './_ui/foundry';
import { TextField } from './_ui/fields';
import { bayArt, weaponArt } from './_ui/art';
import type { WeaponDef } from '@mech/sim';

type Family = 'all' | WeaponDef['family'];

const FAMILIES: Family[] = ['all', 'ballistic', 'energy', 'missile', 'utility'];

/** Right-hand icon rail, mirroring the loadout ref's STORAGE/PAINT/... column. */
const RAIL: [string, string][] = [
  ['▣', 'Storage'],
  ['◈', 'Hangar'],
  ['⌁', 'Systems'],
  ['◎', 'Test fire'],
];

export function LoadoutScreen() {
  const content = useStore((s) => s.content);
  const profile = useStore((s) => s.profile);
  const draft = useStore((s) => s.draftLoadout);
  const activePresetId = useStore((s) => s.activePresetId);
  const presetsDirty = useStore((s) => s.presetsDirty);
  const presetsSaving = useStore((s) => s.presetsSaving);
  const go = useStore((s) => s.go);
  const equip = useStore((s) => s.equip);
  const loadPreset = useStore((s) => s.loadPreset);
  const savePreset = useStore((s) => s.savePreset);
  const renamePreset = useStore((s) => s.renamePreset);
  const deletePreset = useStore((s) => s.deletePreset);
  const editLoadout = useStore((s) => s.editLoadout);

  const build = useLoadoutMath(draft, content);

  // Reaching the loadout without passing through the hangar must still show a
  // build rather than the empty state.
  useSeededDraft();

  const [selected, setSelected] = useState(0);
  const [family, setFamily] = useState<Family>('all');
  const [saveOpen, setSaveOpen] = useState(false);
  const [storageOpen, setStorageOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const unlockedWeapons = useMemo(
    () => new Set(profile?.unlocks.weapons ?? []),
    [profile],
  );
  const weaponList = useMemo(() => {
    if (!content) return [];
    const list = Object.values(content.weapons);
    return family === 'all' ? list : list.filter((w) => w.family === family);
  }, [content, family]);

  const presets = profile?.presets ?? [];

  if (!content || !draft) {
    return (
      <div className="loadout2" id="main">
        <div className="loadout2__top">
          <h1 className="loadout2__title">
            <i>//</i> Loadout
          </h1>
          <div className="loadout2__meta" />
        </div>
        <NFPanel title="No chassis fitted">
          <p className="nf-label" style={{ marginBottom: 'var(--s4)' }}>
            Content is still loading, or this career has no build yet.
          </p>
          <NFButton variant="amber" onClick={() => go('hangar')}>
            Open the hangar
          </NFButton>
        </NFPanel>
      </div>
    );
  }

  const c = build.chassis;

  function assignWeapon(weapon: WeaponDef) {
    if (!unlockedWeapons.has(weapon.id)) {
      useStore
        .getState()
        .toast(
          `${weapon.name} is locked. Level up or complete challenges to requisition it.`,
          'error',
        );
      return;
    }
    const slot = build.slots[selected];
    if (slot && rankOf(weapon.slot) <= rankOf(slot.slot)) {
      equip(selected, weapon.id);
      return;
    }
    const firstFit = build.slots.findIndex((s) => rankOf(weapon.slot) <= rankOf(s.slot));
    if (firstFit >= 0) {
      equip(firstFit, weapon.id);
      setSelected(firstFit);
    } else {
      useStore
        .getState()
        .toast(`${weapon.name} needs a ${weapon.slot} hardpoint. This chassis has none.`, 'error');
    }
  }

  function openSave() {
    setPresetName(presets.find((p) => p.id === activePresetId)?.name ?? '');
    setSaveOpen(true);
  }

  async function commitSave() {
    const name = presetName.trim() || 'Unnamed build';
    if (activePresetId) await renamePreset(activePresetId, name);
    await savePreset(name);
    setSaveOpen(false);
  }

  return (
    <div className="loadout2" id="main">
      {/* ---- Angled header ------------------------------------------------ */}
      <div className="loadout2__top">
        <h1 className="loadout2__title">
          <i>//</i> Loadout
        </h1>
        <div className="loadout2__meta">
          <div className="loadout2__metacell">
            <b>{c?.className ?? '—'}</b>
            <span>Class</span>
          </div>
          <div className="loadout2__metacell">
            <b className="nf-num">{c?.tons ?? 0}t</b>
            <span>Tonnage</span>
          </div>
          <div className="loadout2__metacell">
            <b className="nf-num">
              {build.slots.length - build.emptySlots} / {build.slots.length}
            </b>
            <span>Hardpoints</span>
          </div>
          <div className="loadout2__metacell">
            <b className="nf-num">{build.alphaHeat}</b>
            <span>Alpha heat</span>
          </div>
          <span className="loadout2__foot-spacer" />
          {presetsDirty && <NFChip tone="amber">Unsaved</NFChip>}
        </div>
      </div>

      {/* ---- Body ---------------------------------------------------------- */}
      <div className="loadout2__body">
        {/* Bay + mech stats */}
        <div className="loadout2__bay">
          <img className="loadout2__bayart" src={bayArt(c?.id)} alt={`${c?.className ?? ''} bay`} />
          <div className="loadout2__baystats">
            <NFPanel title="Mech stats" flush ticks>
              <div className="loadout2__statgrid">
                <div>
                  <NFStat k="Armour" v={c?.armor ?? 0} />
                  <NFStat k="Heatsink" v={`${c?.heatsink ?? 0}/turn`} />
                  <NFStat k="Alpha dmg" v={Math.round(build.alphaDamage)} />
                  <NFStat
                    k="Ammo"
                    v={build.hasUnlimitedAmmo ? `${build.totalAmmo}+∞` : build.totalAmmo}
                  />
                </div>
                <div className="loadout2__bars">
                  <Bar label="Firepower" value={build.alphaDamage} max={400} />
                  <Bar label="Mobility" value={c?.moveBudget ?? 0} max={120} />
                  <Bar label="Durability" value={c?.armor ?? 0} max={200} />
                  <Bar
                    label="Heat mgmt"
                    value={build.turnsToOverload === Infinity ? 10 : build.turnsToOverload}
                    max={10}
                  />
                </div>
              </div>
            </NFPanel>
          </div>
        </div>

        {/* Weapon inventory */}
        <NFPanel flush className="loadout2__inv">
          <div className="loadout2__invhead">
            <span className="loadout2__invtitle">Weapons</span>
            <span className="nf-tabs" role="group" aria-label="Filter by family">
              {FAMILIES.map((f) => (
                <button
                  key={f}
                  type="button"
                  className="nf-tab"
                  data-fam={f === 'all' ? undefined : f}
                  aria-pressed={family === f}
                  onClick={() => setFamily(f)}
                >
                  {f}
                </button>
              ))}
            </span>
          </div>

          {/* Hardpoint selector — which mount the next card click fills. */}
          <div className="loadout2__invhead" style={{ paddingTop: 0, flexWrap: 'wrap' }}>
            {build.slots.map((slot) => (
              <button
                key={slot.index}
                type="button"
                className="nf-btn nf-btn--sm"
                style={
                  selected === slot.index
                    ? { ['--face' as string]: 'var(--amber)', ['--face-hi' as string]: 'var(--amber-hi)', ['--face-lo' as string]: 'var(--amber-deep)', ['--fg' as string]: 'var(--ink-on-light)' }
                    : undefined
                }
                onClick={() => setSelected(slot.index)}
              >
                <span>
                  {slot.slot} · {slot.weapon?.name ?? 'Empty'}
                </span>
              </button>
            ))}
            {build.slots[selected]?.weapon && (
              <button
                type="button"
                className="nf-btn nf-btn--sm nf-btn--dark"
                onClick={() => equip(selected, null)}
              >
                <span>Clear mount</span>
              </button>
            )}
          </div>

          <div className="loadout2__grid">
            {weaponList.map((w) => {
              const locked = !unlockedWeapons.has(w.id);
              const equipped = draft.hardpoints.includes(w.id);
              return (
                <button
                  key={w.id}
                  type="button"
                  className="nf-wcard"
                  data-fam={w.family}
                  data-selected={equipped}
                  disabled={locked}
                  onClick={() => assignWeapon(w)}
                  title={w.description}
                >
                  <span className="nf-wcard__inner">
                    <span className="nf-wcard__tab">{w.family}</span>
                    <img className="nf-wcard__art" src={weaponArt(w.id)} alt="" />
                    <span className="nf-wcard__name">{w.name}</span>
                    <span className="nf-wcard__stats">
                      <NFStat k="Damage" v={w.damage} />
                      <NFStat k="Heat" v={w.heat} />
                      <NFStat k="Ammo" v={w.ammo < 0 ? '∞' : w.ammo} />
                      <NFStat k="Cycle" v={w.cycleCost} />
                    </span>
                    <span className="nf-wcard__foot">
                      {locked ? 'Locked' : equipped ? 'Equipped' : `${w.slot} mount`}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {build.notes.length > 0 && (
            <div className="stack stack--sm" style={{ padding: 'var(--s3)' }}>
              {build.notes.map((n, i) => (
                <Banner
                  key={i}
                  tone={n.tone === 'bad' ? 'error' : n.tone === 'warn' ? 'warn' : 'info'}
                >
                  {n.text}
                </Banner>
              ))}
            </div>
          )}
        </NFPanel>

        {/* Icon rail */}
        <div className="loadout2__rail">
          {RAIL.map(([glyph, label]) => (
            <button
              key={label}
              type="button"
              className="loadout2__railbtn"
              onClick={() => {
                if (label === 'Storage') setStorageOpen(true);
                else if (label === 'Hangar') go('hangar');
                else if (label === 'Systems') go('settings');
                else go('proving');
              }}
            >
              <b aria-hidden="true" style={{ fontSize: 18 }}>
                {glyph}
              </b>
              <span>{label}</span>
            </button>
          ))}
          <div className="loadout2__railbtn loadout2__railbtn--stat">
            <b className="nf-num">{c?.tons ?? 0}t</b>
            <span>Tonnage</span>
          </div>
        </div>
      </div>

      {/* ---- Action bar ---------------------------------------------------- */}
      <div className="loadout2__foot">
        <NFButton variant="dark" onClick={() => go('hangar')}>
          « Back
        </NFButton>
        <NFButton onClick={openSave} disabled={presetsSaving}>
          {activePresetId ? 'Save changes' : 'Save as preset'}
        </NFButton>
        {activePresetId && (
          <NFButton variant="dark" onClick={() => setConfirmDelete(activePresetId)}>
            Delete preset
          </NFButton>
        )}
        <span className="loadout2__foot-spacer" />
        <NFButton variant="red" size="lg" onClick={() => go('play')}>
          Deploy ▶
        </NFButton>
      </div>

      {/* ---- Preset storage ------------------------------------------------- */}
      {storageOpen && (
        <Modal
          title="Preset bays"
          index="PB"
          onClose={() => setStorageOpen(false)}
          actions={
            <Button variant="ghost" onClick={() => setStorageOpen(false)}>
              Close
            </Button>
          }
        >
          <div className="presetrow">
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                className="presetslot"
                data-active={p.id === activePresetId}
                onClick={() => {
                  loadPreset(p.id);
                  setStorageOpen(false);
                }}
              >
                <span className="u-stencil u-tiny">{p.name}</span>
                <span className="u-tiny u-dim">
                  {content.chassis[p.loadout.chassisId]?.name ?? '?'}
                </span>
              </button>
            ))}
            {Array.from({ length: Math.max(0, 8 - presets.length) }).map((_, i) => (
              <button
                key={`empty-${i}`}
                type="button"
                className="presetslot presetslot--empty"
                onClick={() => {
                  editLoadout(null);
                  setStorageOpen(false);
                }}
              >
                <span className="u-dim u-tiny">Empty bay</span>
              </button>
            ))}
          </div>
        </Modal>
      )}

      {saveOpen && (
        <Modal
          title="Save preset"
          index="SV"
          onClose={() => setSaveOpen(false)}
          actions={
            <>
              <Button variant="ghost" onClick={() => setSaveOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={() => void commitSave()}
                disabled={!presetName.trim()}
              >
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
              <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
                Keep it
              </Button>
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
    </div>
  );
}

function Bar({ label, value, max }: { label: string; value: number; max: number }) {
  return (
    <span className="loadout2__bar">
      <span>{label}</span>
      <NFSegs value={value} max={max} />
    </span>
  );
}

function rankOf(slot: 'S' | 'M' | 'L'): number {
  return { S: 0, M: 1, L: 2 }[slot];
}
