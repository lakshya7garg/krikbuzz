import { FormEvent, useState } from 'react';
import { ApiError, apiFetch } from '../lib/api';
import type { PublicUser } from '../types/api';

interface AskPanelProps {
  matchId: string;
  token: string | null;
  user: PublicUser | null;
  onRequireAuth: () => void;
}

const SAMPLE_QUESTIONS = [
  'What is the current score?',
  'Who is the top scorer?',
  'Who is the best bowler?',
  'What happened in the last over?',
  'What is the target?',
];

export function AskPanel({ matchId, token, user, onRequireAuth }: AskPanelProps) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<{ answer: string; grounded: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submitQuestion(qText: string) {
    if (!token) {
      onRequireAuth();
      return;
    }
    const trimmed = qText.trim();
    if (!trimmed || asking) return;

    setAsking(true);
    setError(null);
    try {
      const res = await apiFetch<{ answer: string; intent: string; grounded: boolean }>(
        `/api/matches/${encodeURIComponent(matchId)}/ask`,
        {
          method: 'POST',
          token,
          body: { question: trimmed },
        },
      );
      setResult({ answer: res.answer, grounded: res.grounded });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not ask the match.');
    } finally {
      setAsking(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(question);
  }

  return (
    <div className="panel-stack">
      <p className="muted-note" style={{ margin: 0 }}>
        Ask factual questions about the current cycle. Answers are computed from live ball data.
      </p>

      <div className="chip-row" aria-label="Sample questions">
        {SAMPLE_QUESTIONS.map((sample) => (
          <button
            key={sample}
            type="button"
            className="toggle-chip"
            onClick={() => {
              setQuestion(sample);
              void submitQuestion(sample);
            }}
          >
            {sample}
          </button>
        ))}
      </div>

      {!user ? (
        <div className="muted-note">
          <button type="button" className="link-btn" onClick={onRequireAuth}>
            Sign in
          </button>{' '}
          to ask the match.
        </div>
      ) : (
        <form className="inline-form" onSubmit={handleSubmit}>
          <label htmlFor="ask-input" className="sr-only">
            Ask a match question
          </label>
          <input
            id="ask-input"
            className="input"
            type="text"
            maxLength={300}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g. Who is the top scorer?"
          />
          <button type="submit" className="btn btn--pitch" disabled={asking || !question.trim()}>
            {asking ? '...' : 'Ask'}
          </button>
        </form>
      )}

      {error && (
        <p className="feedback feedback--error" role="alert">
          {error}
        </p>
      )}

      {result && (
        <div
          className={`ask-answer ${result.grounded ? '' : 'ask-answer--refusal'}`}
          role="status"
          aria-live="polite"
        >
          {result.answer}
        </div>
      )}
    </div>
  );
}
