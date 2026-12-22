import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiFetch } from '../lib/api';
import type {
  LeaderboardEntry,
  PredictionBucket,
  PredictionItem,
  PublicUser,
} from '../types/api';
import { EmptyState } from './EmptyState';

interface PredictionsPanelProps {
  matchId: string;
  token: string | null;
  user: PublicUser | null;
  openPrediction: { innings: 1 | 2; over: number } | null;
  lockedOver: { innings: 1 | 2; over: number } | null;
  leaderboard: LeaderboardEntry[];
  onRequireAuth: () => void;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5', hint: 'Tight over' },
  { value: '6-10', label: '6–10', hint: 'Steady' },
  { value: '11+', label: '11+', hint: 'Big over' },
];

export function PredictionsPanel({
  matchId,
  token,
  user,
  openPrediction,
  lockedOver,
  leaderboard,
  onRequireAuth,
}: PredictionsPanelProps) {
  const [myPicks, setMyPicks] = useState<PredictionItem[]>([]);
  const [loadingPicks, setLoadingPicks] = useState(false);
  const [submitting, setSubmitting] = useState<PredictionBucket | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const loadMyPicks = useCallback(async () => {
    if (!token) {
      setMyPicks([]);
      return;
    }
    setLoadingPicks(true);
    try {
      const res = await apiFetch<{ predictions: PredictionItem[] }>(
        `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
        { token },
      );
      setMyPicks(res.predictions);
    } catch {
      // ignore
    } finally {
      setLoadingPicks(false);
    }
  }, [matchId, token]);

  useEffect(() => {
    void loadMyPicks();
  }, [loadMyPicks, leaderboard]);

  const currentPick = openPrediction
    ? myPicks.find(
        (p) =>
          p.innings === openPrediction.innings &&
          p.over === openPrediction.over &&
          p.status === 'pending',
      )
    : undefined;

  const isLocked = Boolean(
    openPrediction &&
      lockedOver &&
      lockedOver.innings === openPrediction.innings &&
      lockedOver.over === openPrediction.over,
  );

  async function handlePick(bucket: PredictionBucket) {
    if (!token) {
      onRequireAuth();
      return;
    }
    if (!openPrediction) return;

    setSubmitting(bucket);
    setFeedback(null);
    try {
      const res = await apiFetch<{ prediction: PredictionItem }>(
        `/api/matches/${encodeURIComponent(matchId)}/predictions`,
        {
          method: 'POST',
          token,
          body: {
            innings: openPrediction.innings,
            over: openPrediction.over,
            bucket,
          },
        },
      );
      setMyPicks((prev) => [res.prediction, ...prev]);
      setFeedback({
        kind: 'ok',
        text: `Locked in ${bucket} runs for Innings ${openPrediction.innings}, Over ${openPrediction.over}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not submit prediction.',
      });
    } finally {
      setSubmitting(null);
    }
  }

  const myRank = user ? leaderboard.find((e) => e.userId === user.id) : undefined;

  return (
    <div className="panel-stack">
      <div className="predict-box">
        <div className="predict-head">
          <h3 className="sub-heading">
            {openPrediction
              ? `Predict Innings ${openPrediction.innings}, Over ${openPrediction.over}`
              : 'Next over'}
          </h3>
          {openPrediction && (
            <span className="status-note">
              {isLocked
                ? `Over ${openPrediction.over} locked`
                : `Locks when over ${openPrediction.over} starts`}
            </span>
          )}
        </div>

        {!user && (
          <p className="muted-note">
            <button type="button" className="link-btn" onClick={onRequireAuth}>
              Sign in
            </button>{' '}
            to predict runs (10 pts exact, 3 pts neighbour).
          </p>
        )}

        <div className="bucket-grid" role="group" aria-label="Runs bucket prediction">
          {BUCKETS.map((b) => {
            const selected = currentPick?.bucket === b.value;
            return (
              <button
                key={b.value}
                type="button"
                className={`bucket-btn ${selected ? 'bucket-btn--selected' : ''}`}
                disabled={Boolean(currentPick) || isLocked || submitting !== null || !openPrediction}
                onClick={() => handlePick(b.value)}
              >
                <span className="bucket-main">{b.label}</span>
                <span className="bucket-sub">{selected ? 'Your pick' : b.hint}</span>
              </button>
            );
          })}
        </div>

        {feedback && (
          <p className={`feedback ${feedback.kind === 'error' ? 'feedback--error' : 'feedback--ok'}`} role="status">
            {feedback.text}
          </p>
        )}
      </div>

      {user && (
        <div className="my-picks-box">
          <div className="predict-head">
            <h3 className="sub-heading">My recent picks</h3>
            {myRank && (
              <span className="rank-pill">
                Rank #{myRank.rank} · {myRank.points} pts
              </span>
            )}
          </div>
          {loadingPicks ? (
            <EmptyState kind="loading" title="Loading your picks" />
          ) : myPicks.length === 0 ? (
            <p className="muted-note">No predictions yet. Pick a bucket above.</p>
          ) : (
            <ul className="pick-list">
              {myPicks.slice(0, 5).map((p) => (
                <li key={p.id} className="pick-row">
                  <span>
                    Inn {p.innings} Ov {p.over}: <strong>{p.bucket}</strong>
                  </span>
                  <span className={`pick-status pick-status--${p.status}`}>
                    {p.status === 'scored'
                      ? `${p.actualRuns} runs (+${p.points} pts)`
                      : p.status === 'void'
                        ? 'Void (unbowled)'
                        : 'Pending'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div>
        <h3 className="sub-heading">Leaderboard (all cycles)</h3>
        {leaderboard.length === 0 ? (
          <EmptyState
            kind="empty"
            title="No scored predictions yet"
            detail="Points appear as soon as the first over finishes."
          />
        ) : (
          <table className="lb-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Fan</th>
                <th>Exact</th>
                <th>Pts</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.slice(0, 15).map((row) => (
                <tr key={row.userId} className={row.userId === user?.id ? 'lb-row--me' : ''}>
                  <td>{row.rank}</td>
                  <td>{row.name}</td>
                  <td>{row.exactHits}</td>
                  <td>
                    <strong>{row.points}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
