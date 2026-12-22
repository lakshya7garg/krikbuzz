import type { BallItem, InningsSummaryItem } from '../types/api';
import { EmptyState } from './EmptyState';

interface BallFeedProps {
  balls: BallItem[];
  summaries: InningsSummaryItem[];
  loading: boolean;
}

function getOutcomeBadge(ball: BallItem): { text: string; cls: string } {
  if (ball.isWicket) return { text: 'WICKET', cls: 'ball-outcome ball-outcome--wicket' };
  if (ball.runsOffBat === 6) return { text: 'SIX', cls: 'ball-outcome ball-outcome--six' };
  if (ball.runsOffBat === 4) return { text: 'FOUR', cls: 'ball-outcome ball-outcome--four' };
  if (ball.extras.type === 'wide') return { text: 'Wd', cls: 'ball-outcome' };
  if (ball.extras.type === 'no-ball') return { text: 'Nb', cls: 'ball-outcome' };
  return { text: String(ball.totalRuns), cls: 'ball-outcome' };
}

export function BallFeed({ balls, summaries, loading }: BallFeedProps) {
  if (loading) {
    return <EmptyState kind="loading" title="Loading ball-by-ball feed" />;
  }

  return (
    <section aria-label="Ball-by-ball commentary">
      {summaries.map((s) => (
        <article key={`summary-${s.cycle}-${s.innings}`} className="summary-card">
          <h3>
            Innings {s.innings} Summary · {s.snapshot.runs}/{s.snapshot.wickets} ({s.snapshot.overs}{' '}
            ov)
          </h3>
          <ul>
            {s.highlights.map((h, i) => (
              <li key={`${s.cycle}-${s.innings}-${i}`}>{h}</li>
            ))}
          </ul>
        </article>
      ))}

      {balls.length === 0 ? (
        <EmptyState
          kind="empty"
          title="No balls bowled yet"
          detail="Waiting for the next delivery from the live simulator."
        />
      ) : (
        <ol className="ball-list">
          {balls.map((ball) => {
            const badge = getOutcomeBadge(ball);
            return (
              <li key={ball.seq} className="ball-row">
                <span className="ball-over-label">{ball.label}</span>
                <span className={badge.cls}>{badge.text}</span>
                <div>
                  <p className="ball-text">{ball.commentary}</p>
                  <div className="ball-sub">
                    {ball.bowler} to {ball.batter} · {ball.battingTeam} {ball.totalRuns} run
                    {ball.totalRuns === 1 ? '' : 's'}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
