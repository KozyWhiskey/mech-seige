import { useMemo } from 'react';
import { useStore } from '../store';
import { useCountUp } from '../hooks/useTicker';
import { Screen } from './_ui/Chrome';
import { Button, Chip, EmptyState, KV, Plate, Readout } from './_ui/kit';
import { teamColor } from './_ui/mech';

export function ResultsScreen() {
  const result = useStore((s) => s.result);
  const rewards = useStore((s) => s.rewards);
  const matchState = useStore((s) => s.matchState);
  const matchLabel = useStore((s) => s.matchLabel);
  const matchSetup = useStore((s) => s.matchSetup);
  const matchOrigin = useStore((s) => s.matchOrigin);
  const profile = useStore((s) => s.profile);
  const content = useStore((s) => s.content);
  const localMechIds = useStore((s) => s.localMechIds);
  const startLocalMatch = useStore((s) => s.startLocalMatch);
  const quitMatch = useStore((s) => s.quitMatch);
  const go = useStore((s) => s.go);

  const rows = useMemo(() => {
    if (!matchState) return [];
    return matchState.mechs
      .map((m) => ({
        mech: m,
        accuracy: m.stats.shotsFired ? Math.round((m.stats.directHits / m.stats.shotsFired) * 100) : 0,
        won:
          result?.winningTeam !== null && result?.winningTeam !== undefined
            ? m.team === result.winningTeam
            : result?.winnerIds.includes(m.id) ?? false,
      }))
      .sort((a, b) => b.mech.stats.damageDealt - a.mech.stats.damageDealt);
  }, [matchState, result]);

  const myReward = rewards.find((r) => r.profileId === profile?.id);
  const xpShown = useCountUp(myReward?.xpGained ?? 0, 1100, !!myReward);
  const salvageShown = useCountUp(myReward?.salvageGained ?? 0, 1100, !!myReward);

  if (!result || !matchState) {
    return (
      <Screen title="Debrief">
        <EmptyState mark="—" title="No match to report">
          <Button variant="primary" onClick={() => go('hangar')}>Back to hangar</Button>
        </EmptyState>
      </Screen>
    );
  }

  const won = result.winningTeam !== null && localMechIds.some((id) => matchState.mechs[id]?.team === result.winningTeam);

  function rematch() {
    if (matchOrigin === 'lobby') {
      go('lobby');
      return;
    }
    if (matchSetup) void startLocalMatch(matchSetup, matchLabel, matchOrigin);
  }

  return (
    <Screen eyebrow={matchLabel} title={won ? 'Victory' : result.winningTeam === null ? 'Draw' : 'Defeat'}>
      <div className="results">
        <Plate
          index="RES"
          title="Outcome"
          tone={won ? 'live' : 'default'}
          className="results__banner"
          bracketed
        >
          <div className="row row--between row--wrap">
            <div>
              <p className="u-stencil u-tiny u-dim">{reasonLabel(result.reason)}</p>
              <h2 className="onboard__bigline">{won ? 'Mission complete' : result.winningTeam === null ? 'No survivors' : 'Mech destroyed'}</h2>
            </div>
            {myReward?.newLevel && (
              <Chip tone="amber">Level up → {myReward.newLevel}</Chip>
            )}
          </div>
        </Plate>

        {myReward && (
          <Plate index="XP" title="Debrief rewards" className="results__rewards">
            <div className="statgrid">
              <Readout label="XP earned" value={Math.round(xpShown).toLocaleString()} tone="var(--foundry)" />
              <Readout label="Salvage earned" value={Math.round(salvageShown).toLocaleString()} tone="var(--coolant)" />
            </div>
            {myReward.unlockedIds.length > 0 && (
              <div className="stack stack--sm" style={{ marginTop: 'var(--s4)' }}>
                <p className="u-stencil u-tiny">Unlocked</p>
                <div className="row row--wrap">
                  {myReward.unlockedIds.map((id) => (
                    <Chip key={id} tone="ok">
                      {content?.chassis[id]?.name ?? content?.weapons[id]?.name ?? id}
                    </Chip>
                  ))}
                </div>
              </div>
            )}
          </Plate>
        )}

        <Plate index="STD" title="Standings" className="results__table">
          <table className="dtable">
            <thead>
              <tr>
                <th>Pilot</th>
                <th className="u-right">Dmg dealt</th>
                <th className="u-right">Kills</th>
                <th className="u-right">Accuracy</th>
                <th className="u-right">Shots</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ mech, accuracy, won: rowWon }) => (
                <tr key={mech.id} data-self={localMechIds.includes(mech.id)}>
                  <td>
                    <span className="row" style={{ gap: 8 }}>
                      <span style={{ width: 8, height: 8, background: teamColor(mech.team), flex: 'none' }} />
                      {mech.name}
                      {rowWon && <Chip tone="ok">Won</Chip>}
                      {!mech.alive && <Chip tone="bad">KIA</Chip>}
                    </span>
                  </td>
                  <td className="u-right u-mono">{Math.round(mech.stats.damageDealt)}</td>
                  <td className="u-right u-mono">{mech.stats.kills}</td>
                  <td className="u-right u-mono">{accuracy}%</td>
                  <td className="u-right u-mono">{mech.stats.shotsFired}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="stack stack--sm" style={{ marginTop: 'var(--s4)' }}>
            <KV k="Round" v={matchState.round} />
            <KV k="Ended on tick" v={result.endedOnTick} />
          </div>
        </Plate>

        <div className="row row--end row--wrap" style={{ gap: 'var(--s3)' }}>
          <Button variant="ghost" size="lg" onClick={quitMatch}>
            Back to hangar
          </Button>
          <Button variant="primary" size="lg" onClick={rematch}>
            {matchOrigin === 'lobby' ? 'Return to lobby' : 'Rematch'}
          </Button>
        </div>
      </div>
    </Screen>
  );
}

function reasonLabel(reason: string): string {
  return { elimination: 'Elimination', objective: 'Objective', timeout: 'Timeout' }[reason] ?? reason;
}
