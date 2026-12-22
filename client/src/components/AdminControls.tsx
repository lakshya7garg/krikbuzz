import { useState } from 'react';
import { ApiError, apiFetch } from '../lib/api';
import type { PublicUser } from '../types/api';

interface AdminControlsProps {
  matchId: string;
  token: string | null;
  user: PublicUser | null;
}

export function AdminControls({ matchId, token, user }: AdminControlsProps) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  if (!user || user.role !== 'admin' || !token) {
    return null;
  }

  async function handleSimulate() {
    setBusy(true);
    setNote(null);
    try {
      const res = await apiFetch<{ ball: { seq: number; label: string } }>(
        `/api/matches/${encodeURIComponent(matchId)}/simulate`,
        { method: 'POST', token },
      );
      setNote(`Simulated ${res.ball.label} (#${res.ball.seq})`);
    } catch (err) {
      setNote(err instanceof ApiError ? err.message : 'Simulate failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-bar">
      <button type="button" className="btn btn--secondary" disabled={busy} onClick={handleSimulate}>
        {busy ? 'Simulating...' : 'Simulate next ball'}
      </button>
      {note && <span className="muted-note">{note}</span>}
    </div>
  );
}
