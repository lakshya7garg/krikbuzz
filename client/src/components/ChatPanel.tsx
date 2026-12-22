import { FormEvent, useEffect, useState } from 'react';
import { ApiError, apiFetch } from '../lib/api';
import type { ChatMessageItem, PublicUser } from '../types/api';
import { EmptyState } from './EmptyState';

interface ChatPanelProps {
  matchId: string;
  token: string | null;
  user: PublicUser | null;
  messages: ChatMessageItem[];
  onRequireAuth: () => void;
}

export function ChatPanel({ matchId, token, user, messages, onRequireAuth }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSec((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSec]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!token) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed || sending || cooldownSec > 0) return;

    setSending(true);
    setError(null);
    try {
      await apiFetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
        method: 'POST',
        token,
        body: { text: trimmed },
      });
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          const wait = err.retryAfterSec ?? 10;
          setCooldownSec(wait);
          setError(`Slow down: max 5 messages per 10 s. Try again in ${wait} s.`);
        } else if (err.status === 422) {
          setError('Message blocked by chat moderation. Keep it respectful.');
        } else {
          setError(err.message);
        }
      } else {
        setError('Could not send message.');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="panel-stack">
      <div className="chat-feed" aria-live="polite" aria-label="Fan chat messages">
        {messages.length === 0 ? (
          <EmptyState kind="empty" title="No chat yet" detail="Be the first fan to cheer." />
        ) : (
          messages.map((m) => (
            <div key={m.id} className="chat-item">
              <div className="chat-meta">
                <strong>{m.userName}</strong>
                <span>{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              </div>
              <p className="chat-text">{m.text}</p>
            </div>
          ))
        )}
      </div>

      {!user ? (
        <div className="muted-note">
          <button type="button" className="link-btn" onClick={onRequireAuth}>
            Sign in
          </button>{' '}
          to join fan chat.
        </div>
      ) : (
        <form className="inline-form" onSubmit={handleSend}>
          <label htmlFor="chat-input" className="sr-only">
            Chat message
          </label>
          <input
            id="chat-input"
            className="input"
            type="text"
            maxLength={300}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={cooldownSec > 0 ? `Wait ${cooldownSec}s...` : 'Say something about the match...'}
            disabled={cooldownSec > 0}
          />
          <button
            type="submit"
            className="btn btn--pitch"
            disabled={sending || cooldownSec > 0 || !text.trim()}
          >
            {cooldownSec > 0 ? `${cooldownSec}s` : sending ? '...' : 'Send'}
          </button>
        </form>
      )}

      {error && (
        <p className="feedback feedback--error" role="alert">
          {cooldownSec > 0 ? `Rate limited: wait ${cooldownSec}s before sending.` : error}
        </p>
      )}
    </div>
  );
}
