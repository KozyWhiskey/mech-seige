import { useEffect, useState } from 'react';
import { api, asApiFailure, type LeaderboardBoard, type LeaderboardResponse } from '../api';
import { useStore } from '../store';
import { Screen } from './_ui/Chrome';
import { Banner, Chip, Plate, Spinner } from './_ui/kit';

const BOARDS: { value: LeaderboardBoard; label: string }[] = [
  { value: 'wins', label: 'Wins' },
  { value: 'kills', label: 'Kills' },
  { value: 'damage', label: 'Damage' },
  { value: 'accuracy', label: 'Accuracy' },
  { value: 'level', label: 'Level' },
];

export function LeaderboardScreen() {
  const profile = useStore((s) => s.profile);
  const go = useStore((s) => s.go);
  const [board, setBoard] = useState<LeaderboardBoard>('wins');
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .leaderboard(board)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setError(asApiFailure(err).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [board]);

  return (
    <Screen eyebrow="Global standings" title="Leaderboard" onBack={() => go('hangar')}>
      <div className="seg" role="tablist" aria-label="Leaderboard column" style={{ marginBottom: 'var(--s5)' }}>
        {BOARDS.map((b) => (
          <button
            key={b.value}
            role="tab"
            type="button"
            className="seg__opt"
            aria-selected={board === b.value}
            onClick={() => setBoard(b.value)}
          >
            {b.label}
          </button>
        ))}
      </div>

      {error && <Banner>{error}</Banner>}

      <Plate index="LB" title={`Top pilots — ${board}`} bracketed>
        {loading && !data ? (
          <Spinner label="Pulling standings…" />
        ) : data && data.rows.length > 0 ? (
          <table className="dtable">
            <thead>
              <tr>
                <th>#</th>
                <th>Pilot</th>
                <th className="u-right">Level</th>
                <th className="u-right">Wins</th>
                <th className="u-right">Kills</th>
                <th className="u-right">Damage</th>
                <th className="u-right">Accuracy</th>
                <th className="u-right">Matches</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.profileId} data-self={r.profileId === profile?.id}>
                  <td className="u-mono">{r.rank}</td>
                  <td>
                    {r.displayName}
                    {r.profileId === profile?.id && <Chip tone="amber" style={{ marginLeft: 8 }}>You</Chip>}
                  </td>
                  <td className="u-right u-mono">{r.level}</td>
                  <td className="u-right u-mono">{r.wins}</td>
                  <td className="u-right u-mono">{r.kills}</td>
                  <td className="u-right u-mono">{Math.round(r.damageDealt).toLocaleString()}</td>
                  <td className="u-right u-mono">{Math.round(r.accuracy * 100)}%</td>
                  <td className="u-right u-mono">{r.matchesPlayed}</td>
                </tr>
              ))}
              {data.self && !data.rows.some((r) => r.profileId === data.self!.profileId) && (
                <tr data-self="true">
                  <td className="u-mono">{data.self.rank}</td>
                  <td>{data.self.displayName} <Chip tone="amber">You</Chip></td>
                  <td className="u-right u-mono">{data.self.level}</td>
                  <td className="u-right u-mono">{data.self.wins}</td>
                  <td className="u-right u-mono">{data.self.kills}</td>
                  <td className="u-right u-mono">{Math.round(data.self.damageDealt).toLocaleString()}</td>
                  <td className="u-right u-mono">{Math.round(data.self.accuracy * 100)}%</td>
                  <td className="u-right u-mono">{data.self.matchesPlayed}</td>
                </tr>
              )}
            </tbody>
          </table>
        ) : (
          <p className="u-dim">No standings yet — be the first to fight.</p>
        )}
      </Plate>
    </Screen>
  );
}
