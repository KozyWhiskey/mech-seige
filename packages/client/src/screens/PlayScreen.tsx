import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { Screen } from './_ui/Chrome';
import { Banner, Button, EmptyState, Plate } from './_ui/kit';
import { Listbox, Segmented, TextField } from './_ui/fields';
import { hotseatSetup, quickMatchSetup } from './_ui/matchSetup';
import type { AiTier, GameMode } from '@mech/sim';

type Tab = 'quick' | 'create' | 'join' | 'hotseat';

const MODES: { value: GameMode; label: string }[] = [
  { value: 'skirmish', label: 'Skirmish' },
  { value: 'squad', label: 'Squad' },
  { value: 'siege', label: 'Siege' },
  { value: 'duel', label: 'Duel' },
];

const AI_TIERS: { value: AiTier; label: string }[] = [
  { value: 'recruit', label: 'Recruit' },
  { value: 'regular', label: 'Regular' },
  { value: 'veteran', label: 'Veteran' },
  { value: 'ace', label: 'Ace' },
];

export function PlayScreen() {
  const [tab, setTab] = useState<Tab>('quick');
  const content = useStore((s) => s.content);
  const profile = useStore((s) => s.profile);
  const draft = useStore((s) => s.draftLoadout);
  const quick = useStore((s) => s.quick);
  const setQuick = useStore((s) => s.setQuick);
  const startLocalMatch = useStore((s) => s.startLocalMatch);
  const connectLobby = useStore((s) => s.connectLobby);
  const lobbyConnecting = useStore((s) => s.lobbyConnecting);
  const lobbyError = useStore((s) => s.lobbyError);
  const toast = useStore((s) => s.toast);
  const go = useStore((s) => s.go);

  const [createMode, setCreateMode] = useState<GameMode>('skirmish');
  const [createMap, setCreateMap] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [hotseatPlayers, setHotseatPlayers] = useState(2);
  const [hotseatMode, setHotseatMode] = useState<GameMode>('skirmish');

  const maps = useMemo(() => (content ? Object.values(content.maps) : []), [content]);
  const mapOptions = maps.map((m) => ({ value: m.id, label: m.name }));
  const effectiveCreateMap = createMap || maps[0]?.id || '';

  function launchQuick() {
    if (!content || !draft || !profile) return;
    if (!draft.hardpoints.some((w) => w !== null)) {
      toast('Equip at least one weapon in the Hangar bay first.', 'error');
      go('loadout');
      return;
    }
    const setup = quickMatchSetup(content, quick, profile.displayName, draft);
    void startLocalMatch(setup, `Quick match — ${setup.config.mode}`, 'play');
  }

  function launchHotseat() {
    if (!content || !draft || !profile) return;
    if (!draft.hardpoints.some((w) => w !== null)) {
      toast('Equip at least one weapon in the Hangar bay first.', 'error');
      go('loadout');
      return;
    }
    const mapId = maps[0]?.id ?? '';
    const setup = hotseatSetup(content, hotseatMode, mapId, hotseatPlayers, draft);
    void startLocalMatch(setup, 'Hotseat', 'play');
  }

  function createRoom() {
    if (!maps.length) {
      toast('Content still loading.', 'error');
      return;
    }
    connectLobby({ create: true, mode: createMode, mapId: effectiveCreateMap });
  }

  function joinRoom() {
    const code = joinCode.trim().toUpperCase();
    if (code.length !== 6) {
      toast('Join codes are 6 characters.', 'error');
      return;
    }
    connectLobby({ join: code });
  }

  return (
    <Screen eyebrow="Deployment" title="Play" onBack={() => go('hangar')}>
      <div className="seg" role="tablist" aria-label="Play mode" style={{ marginBottom: 'var(--s5)' }}>
        {(
          [
            ['quick', 'Quick Match vs AI'],
            ['create', 'Create Lobby'],
            ['join', 'Join by Code'],
            ['hotseat', 'Hotseat'],
          ] as [Tab, string][]
        ).map(([t, label]) => (
          <button
            key={t}
            role="tab"
            type="button"
            className="seg__opt"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
          >
            {label}
          </button>
        ))}
      </div>

      {!draft && (
        <Banner tone="warn">Fit a loadout in the hangar bay before deploying.</Banner>
      )}

      {tab === 'quick' && (
        <Plate index="QM" title="Quick match vs AI" bracketed>
          <div className="playgrid">
            <Segmented
              label="Mode"
              value={quick.mode}
              options={MODES}
              onChange={(mode) => setQuick({ mode })}
              columns={2}
            />
            <Listbox
              label="Map"
              value={quick.mapId}
              options={mapOptions}
              onChange={(mapId) => setQuick({ mapId })}
            />
            <div className="field">
              <span className="field__label">Opponents</span>
              <input
                type="range"
                className="slider"
                min={1}
                max={7}
                value={quick.opponents}
                style={{ ['--fill' as string]: `${((quick.opponents - 1) / 6) * 100}%` }}
                onChange={(e) => setQuick({ opponents: Number(e.target.value) })}
              />
              <span className="u-mono u-tiny">{quick.opponents}</span>
            </div>
            <Segmented
              label="AI tier"
              value={quick.aiTier}
              options={AI_TIERS}
              onChange={(aiTier) => setQuick({ aiTier })}
              columns={2}
            />
          </div>
          <div className="row row--end" style={{ marginTop: 'var(--s5)' }}>
            <Button variant="primary" size="lg" disabled={!draft} onClick={launchQuick}>
              Deploy
            </Button>
          </div>
        </Plate>
      )}

      {tab === 'create' && (
        <Plate index="CL" title="Create lobby" bracketed>
          <div className="playgrid">
            <Segmented label="Mode" value={createMode} options={MODES} onChange={setCreateMode} columns={2} />
            <Listbox
              label="Map"
              value={effectiveCreateMap}
              options={mapOptions}
              onChange={setCreateMap}
            />
          </div>
          {lobbyError && <Banner>{lobbyError}</Banner>}
          <div className="row row--end" style={{ marginTop: 'var(--s5)' }}>
            <Button variant="primary" size="lg" onClick={createRoom} disabled={lobbyConnecting}>
              {lobbyConnecting ? 'Connecting…' : 'Create lobby'}
            </Button>
          </div>
        </Plate>
      )}

      {tab === 'join' && (
        <Plate index="JC" title="Join by code" bracketed>
          <TextField
            label="Join code"
            value={joinCode}
            maxLength={6}
            placeholder="A1B2C3"
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
          />
          {lobbyError && <Banner>{lobbyError}</Banner>}
          <div className="row row--end" style={{ marginTop: 'var(--s5)' }}>
            <Button variant="primary" size="lg" onClick={joinRoom} disabled={lobbyConnecting}>
              {lobbyConnecting ? 'Connecting…' : 'Join'}
            </Button>
          </div>
        </Plate>
      )}

      {tab === 'hotseat' && (
        <Plate index="HS" title="Hotseat — local multiplayer" bracketed>
          <p className="u-dim" style={{ marginBottom: 'var(--s4)' }}>
            Everyone plays on this machine, passing control each turn. Only your own loadout
            carries over; the rest are field-issued.
          </p>
          <div className="playgrid">
            <Segmented label="Mode" value={hotseatMode} options={MODES} onChange={setHotseatMode} columns={2} />
            <div className="field">
              <span className="field__label">Pilots</span>
              <input
                type="range"
                className="slider"
                min={2}
                max={8}
                value={hotseatPlayers}
                style={{ ['--fill' as string]: `${((hotseatPlayers - 2) / 6) * 100}%` }}
                onChange={(e) => setHotseatPlayers(Number(e.target.value))}
              />
              <span className="u-mono u-tiny">{hotseatPlayers} pilots</span>
            </div>
          </div>
          <div className="row row--end" style={{ marginTop: 'var(--s5)' }}>
            <Button variant="primary" size="lg" disabled={!draft} onClick={launchHotseat}>
              Start hotseat
            </Button>
          </div>
        </Plate>
      )}

      {!maps.length && (
        <EmptyState mark="—" title="No maps loaded">
          Content bundle hasn&apos;t finished loading yet.
        </EmptyState>
      )}
    </Screen>
  );
}
