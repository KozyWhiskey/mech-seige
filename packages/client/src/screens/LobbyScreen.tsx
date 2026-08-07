import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { useClipboard } from '../hooks/useClipboard';
import { Screen } from './_ui/Chrome';
import { Banner, Button, Chip, EmptyState, Plate, Spinner } from './_ui/kit';
import { SelectField, Segmented } from './_ui/fields';
import { teamColor } from './_ui/mech';
import type { AiTier, GameMode } from '@mech/sim';

const AI_TIERS: AiTier[] = ['recruit', 'regular', 'veteran', 'ace'];
const MODES: { value: GameMode; label: string }[] = [
  { value: 'skirmish', label: 'Skirmish' },
  { value: 'squad', label: 'Squad' },
  { value: 'siege', label: 'Siege' },
  { value: 'duel', label: 'Duel' },
];

export function LobbyScreen() {
  const profile = useStore((s) => s.profile);
  const content = useStore((s) => s.content);
  const lobby = useStore((s) => s.lobby);
  const lobbyConnecting = useStore((s) => s.lobbyConnecting);
  const lobbyError = useStore((s) => s.lobbyError);
  const sendLobby = useStore((s) => s.sendLobby);
  const leaveLobby = useStore((s) => s.leaveLobby);
  const draftLoadout = useStore((s) => s.draftLoadout);
  const go = useStore((s) => s.go);
  const [copied, copy] = useClipboard();
  const [addTier, setAddTier] = useState<AiTier>('regular');

  useEffect(() => {
    return () => {
      // Leaving the lobby route (not just navigating within it) drops the socket
      // unless a match has begun — the store already guards that via matchState.
    };
  }, []);

  if (!lobby) {
    return (
      <Screen eyebrow="Staging" title="Lobby" onBack={() => go('play')}>
        {lobbyConnecting ? (
          <Spinner label="Connecting to lobby server…" />
        ) : (
          <EmptyState mark="—" title="No active lobby">
            {lobbyError ?? 'Create or join one from the Play menu.'}
          </EmptyState>
        )}
        {lobbyError && <Banner>{lobbyError}</Banner>}
      </Screen>
    );
  }

  const self = lobby.players.find((p) => p.profileId === profile?.id);
  const isHost = profile?.id === lobby.hostId;
  const maps = content ? Object.values(content.maps) : [];
  const teams = Array.from(new Set(lobby.players.map((p) => p.team))).sort((a, b) => a - b);

  return (
    <Screen eyebrow={`Lobby ${lobby.mode}`} title="Lobby" onBack={() => { leaveLobby(); go('play'); }}>
      <div className="lobby">
        <Plate index="CODE" title="Join code" className="lobby__code" bracketed>
          <div className="joincode">
            <span className="joincode__value u-mono">{lobby.code}</span>
            <Button variant="ghost" onClick={() => void copy(lobby.code)}>
              {copied ? 'Copied' : 'Copy code'}
            </Button>
          </div>
          <p className="u-tiny u-dim">Share this with pilots you want in the fight.</p>
          {lobby.countdownSeconds !== null && (
            <div className="countdown" aria-live="assertive">
              <span className="u-stencil">Deploying in</span>
              <span className="countdown__n u-mono">{lobby.countdownSeconds}</span>
            </div>
          )}
        </Plate>

        <Plate index="HOST" title="Match settings" className="lobby__settings">
          <div className="stack">
            <div className="field">
              <span className="field__label">Mode</span>
              <Chip tone="amber">{MODES.find((m) => m.value === lobby.mode)?.label ?? lobby.mode}</Chip>
            </div>
            {isHost && (
              <SelectField
                label="Map"
                value={lobby.mapId}
                options={maps.map((m) => ({ value: m.id, label: m.name }))}
                onChange={(e) => sendLobby({ t: 'lobby:setMap', mapId: e.target.value })}
              />
            )}
            {!isHost && <p className="u-tiny u-dim">Map: {content?.maps[lobby.mapId]?.name ?? lobby.mapId}</p>}

            {isHost && (
              <div className="row row--wrap" style={{ gap: 'var(--s3)' }}>
                <Segmented
                  value={addTier}
                  options={AI_TIERS.map((t) => ({ value: t, label: t }))}
                  onChange={setAddTier}
                />
                <Button
                  variant="ghost"
                  onClick={() => sendLobby({ t: 'lobby:addBot', tier: addTier, team: nextTeam(teams) })}
                >
                  + Add bot
                </Button>
              </div>
            )}
          </div>
        </Plate>

        <Plate index="ROSTER" title={`Roster (${lobby.players.length}/${lobby.maxPlayers})`} className="lobby__roster">
          <ul className="stack stack--sm">
            {lobby.players.map((p) => (
              <li key={p.profileId} className="lobby-row">
                <span className="lobby-row__team" style={{ background: teamColor(p.team) }} />
                <span className="u-grow">
                  <span className="row" style={{ gap: 8 }}>
                    <span className="lobby-row__name">{p.displayName}</span>
                    {p.isHost && <Chip tone="amber">Host</Chip>}
                    {p.aiTier && <Chip>{p.aiTier} AI</Chip>}
                    <span className="u-tiny u-dim">LVL {p.level}</span>
                  </span>
                </span>
                {isHost && (
                  <SelectField
                    label="Team"
                    value={String(p.team)}
                    options={[0, 1, 2, 3].map((t) => ({ value: String(t), label: `Team ${t + 1}` }))}
                    onChange={(e) => sendLobby({ t: 'lobby:setTeam', profileId: p.profileId, team: Number(e.target.value) })}
                  />
                )}
                <Chip tone={p.ready ? 'ok' : undefined}>{p.ready ? 'Ready' : 'Not ready'}</Chip>
                {isHost && p.aiTier && (
                  <Button size="sm" variant="danger" onClick={() => sendLobby({ t: 'lobby:removeBot', profileId: p.profileId })}>
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Plate>

        <div className="lobby__actions row row--end row--wrap">
          {self && !self.aiTier && (
            <Button
              variant="ghost"
              onClick={() => draftLoadout && sendLobby({ t: 'lobby:setLoadout', loadout: draftLoadout })}
              disabled={!draftLoadout}
            >
              Sync my loadout
            </Button>
          )}
          {self && (
            <Button
              variant={self.ready ? 'default' : 'primary'}
              onClick={() => sendLobby({ t: 'lobby:setReady', ready: !self.ready })}
            >
              {self.ready ? 'Not ready' : 'Ready up'}
            </Button>
          )}
          {isHost && (
            <Button
              variant="primary"
              size="lg"
              disabled={!lobby.players.every((p) => p.ready)}
              onClick={() => sendLobby({ t: 'lobby:start' })}
            >
              Launch match
            </Button>
          )}
        </div>
      </div>
    </Screen>
  );
}

function nextTeam(teams: number[]): number {
  for (let t = 0; t < 8; t++) if (!teams.includes(t)) return t;
  return teams.length;
}
