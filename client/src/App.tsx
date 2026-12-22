import { useState } from 'react';
import { AdminControls } from './components/AdminControls';
import { AskPanel } from './components/AskPanel';
import { AuthModal } from './components/AuthModal';
import { BallFeed } from './components/BallFeed';
import { ChatPanel } from './components/ChatPanel';
import { ConnectionBanner } from './components/ConnectionBanner';
import { EmptyState } from './components/EmptyState';
import { PredictionsPanel } from './components/PredictionsPanel';
import { ScoreHeader } from './components/ScoreHeader';
import { useAuth } from './hooks/useAuth';
import { useMatchStream } from './hooks/useMatchStream';
import { usePreferences } from './hooks/usePreferences';

type TabId = 'live' | 'predict' | 'chat' | 'ask';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('live');
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const { token, user, login, signup, logout } = useAuth();
  const { vibrateEnabled, toggleVibration, triggerVibration } = usePreferences();

  const {
    match,
    cycle,
    scoreboard,
    openPrediction,
    lockedOver,
    balls,
    leaderboard,
    chatMessages,
    summaries,
    loading,
    error,
    wsStatus,
    activeMoment,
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
          {user ? (
            <>
              <span className="score-matchup">
                {user.name} ({user.role})
              </span>
              <button type="button" className="btn btn--secondary" onClick={logout}>
                Sign out
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => setAuthModalOpen(true)}
            >
              Sign in
            </button>
          )}
        </div>
      </header>

      <AdminControls matchId="demo" token={token} user={user} />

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
              <PredictionsPanel
                matchId="demo"
                token={token}
                user={user}
                openPrediction={openPrediction}
                lockedOver={lockedOver}
                leaderboard={leaderboard}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
            {rightTab === 'chat' && (
              <ChatPanel
                matchId="demo"
                token={token}
                user={user}
                messages={chatMessages}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
            {rightTab === 'ask' && (
              <AskPanel
                matchId="demo"
                token={token}
                user={user}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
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

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onLogin={login}
        onSignup={signup}
      />
    </div>
  );
}
