import type { BallMoment, MatchInfo, Scoreboard } from '../types/api';
import { OverStrip } from './OverStrip';

interface ScoreHeaderProps {
  match: MatchInfo | null;
  cycle: number;
  scoreboard: Scoreboard | null;
  activeMoment: BallMoment;
  vibrateEnabled: boolean;
  onToggleVibration: () => void;
}

const MOMENT_WORD: Record<Exclude<BallMoment, 'none'>, string> = {
  four: 'FOUR',
  six: 'SIX',
  wicket: 'WICKET',
};

export function ScoreHeader({
  match,
  cycle,
  scoreboard,
  activeMoment,
  vibrateEnabled,
  onToggleVibration,
}: ScoreHeaderProps) {
  if (!scoreboard) {
    return (
      <section className="score-board" aria-busy="true">
        <div className="skeleton-line" style={{ width: '40%', marginBottom: '8px' }} />
        <div className="skeleton-line" style={{ width: '55%', height: '28px' }} />
      </section>
    );
  }

  const momentClass = activeMoment !== 'none' ? `moment--${activeMoment}` : '';
  const momentWord = activeMoment !== 'none' ? MOMENT_WORD[activeMoment] : null;

  return (
    <section
      className={`score-board ${momentClass}`}
      aria-label="Live scoreboard"
    >
      <div className="score-top">
        <span className="score-matchup">
          {match?.title ?? 'Live Match'} · Innings {scoreboard.innings} · Cycle {cycle}
        </span>
        <div className="score-controls">
          <button
            type="button"
            className="toggle-chip"
            aria-pressed={vibrateEnabled}
            onClick={onToggleVibration}
            title="Vibrate on boundaries and wickets"
          >
            Vibrate: {vibrateEnabled ? 'On' : 'Off'}
          </button>
        </div>
      </div>

      <div className="score-main">
        <div className="score-digits-group" aria-live="polite" aria-atomic="true">
          <span className="score-team">{scoreboard.battingTeam}</span>
          <span
            key={`${scoreboard.runs}-${scoreboard.wickets}`}
            className={`score-runs ${activeMoment !== 'none' ? 'is-rolling' : ''}`}
          >
            {scoreboard.runs}/{scoreboard.wickets}
          </span>
          <span className="score-overs">({scoreboard.overs} ov)</span>
        </div>

        {momentWord && (
          <span className="moment-badge" role="status">
            {momentWord}
          </span>
        )}
      </div>

      <div className="score-meta">
        <span>CRR: {scoreboard.runRate.toFixed(2)}</span>
        <span>Extras: {scoreboard.extras}</span>
        {scoreboard.innings === 2 && scoreboard.target !== null && (
          <>
            <span>Target: {scoreboard.target}</span>
            {scoreboard.isTargetChased ? (
              <strong>{scoreboard.resultText}</strong>
            ) : (
              <span>
                Need {scoreboard.runsNeeded} off {scoreboard.ballsRemaining} (RRR{' '}
                {(scoreboard.requiredRate ?? 0).toFixed(2)})
              </span>
            )}
          </>
        )}
        {scoreboard.innings === 1 && scoreboard.resultText && <strong>{scoreboard.resultText}</strong>}
      </div>

      {(scoreboard.striker || scoreboard.currentBowler) && (
        <div className="score-players">
          {scoreboard.striker && (
            <span>
              Bat: <strong>{scoreboard.striker}*</strong>
              {scoreboard.nonStriker ? ` & ${scoreboard.nonStriker}` : ''}
            </span>
          )}
          {scoreboard.currentBowler && (
            <span>
              Bowl: <strong>{scoreboard.currentBowler}</strong>
            </span>
          )}
        </div>
      )}

      <OverStrip overNumber={scoreboard.currentOverNumber} tokens={scoreboard.overStrip} />
    </section>
  );
}
