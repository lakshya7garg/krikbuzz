import { useState } from 'react';
import { BallFeed } from './components/BallFeed';
import { ConnectionBanner } from './components/ConnectionBanner';
import { EmptyState } from './components/EmptyState';
import { ScoreHeader } from './components/ScoreHeader';
import { useMatchStream } from './hooks/useMatchStream';
import { usePreferences } from './hooks/usePreferences';

type TabId = 'live' | 'predict' | 'chat' | 'ask';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('live');
  const { vibrateEnabled, toggleVibration, triggerVibration } = usePreferences();

  const {
    match,
    cycle,
    scoreboard,
    balls,
    loading,
    error,
    wsStatus,
    activeMoment,
    summaries,
    retry,
  } = useMatchStream('demo', (moment) => {
    triggerVibration(moment);
  });

  const rightTab: Exclude<TabId, 'live'> = activeTab === 'live' ? 'predict' : activeTab;

  return (
    <div className="app-root">
      <header className="topbar">
        <div className="brand-group">
          <h1 className="brand-title">Krikbuzz Live</h1>
          <span className="live-dot">Live</span>
        </div>
        <div className="topbar-actions">
          <span className="score-matchup">Match: demo</span>
        </div>
      </header>

      <div className="score-sticky-wrap">
        <ConnectionBanner status={wsStatus} onRetry={retry} />
        <ScoreHeader
          match={match}
          cycle={cycle}
          scoreboard={scoreboard}
          activeMoment={activeMoment}
          vibrateEnabled={vibrateEnabled}
          onToggleVibration={toggleVibration}
        />
      </div>

      {error ? (
        <main className="workspace">
          <EmptyState kind="error" title="Could not load match" detail={error} onRetry={retry} />
        </main>
      ) : (
        <main className="workspace">
          {/* Left column on desktop; 'live' tab on mobile */}
          <section
            className={`panel-card ${activeTab !== 'live' ? 'mobile-hidden' : ''}`}
            aria-label="Live ball feed"
          >
            <h2 className="section-title">Ball-by-ball</h2>
            <BallFeed balls={balls} summaries={summaries} loading={loading} />
          </section>

          {/* Right column on desktop; Predict / Chat / Ask tabs on mobile */}
          <section
            className={`panel-card ${activeTab === 'live' ? 'mobile-hidden' : ''}`}
            aria-label="Interactive match tools"
          >
            <div className="desktop-tabs" role="tablist" aria-label="Match tools">
              {(['predict', 'chat', 'ask'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={rightTab === tab}
                  className="tab-btn"
                  onClick={() => setActiveTab(tab)}
                >
                  {tab === 'predict' ? 'Predict' : tab === 'chat' ? 'Chat' : 'Ask'}
                </button>
              ))}
            </div>

            {rightTab === 'predict' && (
              <EmptyState kind="empty" title="Predictions" detail="Available in Part 6." />
            )}
            {rightTab === 'chat' && (
              <EmptyState kind="empty" title="Fan chat" detail="Available in Part 6." />
            )}
            {rightTab === 'ask' && (
              <EmptyState kind="empty" title="Ask the match" detail="Available in Part 6." />
            )}
          </section>
        </main>
      )}

      {/* Mobile bottom tab bar */}
      <nav className="mobile-tabs" role="tablist" aria-label="Match views">
        {(['live', 'predict', 'chat', 'ask'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            className="tab-btn"
            onClick={() => setActiveTab(tab)}
          >
            {tab === 'live'
              ? 'Live'
              : tab === 'predict'
                ? 'Predict'
                : tab === 'chat'
                  ? 'Chat'
                  : 'Ask'}
          </button>
        ))}
      </nav>
    </div>
  );
}
