import { FormEvent, useEffect, useRef, useState } from 'react';

type ConnectionState = 'connecting' | 'ok' | 'error';

export default function App() {
  const [healthState, setHealthState] = useState<ConnectionState>('connecting');
  const [healthDetail, setHealthDetail] = useState<string>('Checking /api/health...');

  const [wsState, setWsState] = useState<ConnectionState>('connecting');
  const [wsDetail, setWsDetail] = useState<string>('Connecting to /ws...');
  const [echoInput, setEchoInput] = useState('hello krikbuzz');
  const [lastEcho, setLastEcho] = useState<string>('');
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as { status?: string };
        if (!active) return;
        if (data.status === 'ok') {
          setHealthState('ok');
          setHealthDetail('{"status":"ok"}');
        } else {
          setHealthState('error');
          setHealthDetail('Unexpected response body');
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setHealthState('error');
        setHealthDetail(err instanceof Error ? err.message : 'Request failed');
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws?matchId=demo&since=0`;
    const socket = new WebSocket(wsUrl);
    wsRef.current = socket;

    socket.onopen = () => {
      setWsState('ok');
      setWsDetail('Connected (echo mode)');
    };

    socket.onmessage = (event) => {
      setLastEcho(String(event.data));
    };

    socket.onerror = () => {
      setWsState('error');
      setWsDetail('WebSocket error');
    };

    socket.onclose = () => {
      setWsState((prev) => (prev === 'error' ? 'error' : 'error'));
      setWsDetail('Disconnected');
    };

    return () => {
      wsRef.current = null;
      socket.close();
    };
  }, []);

  function handleSendEcho(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const socket = wsRef.current;
    const text = echoInput.trim();
    if (!socket || socket.readyState !== WebSocket.OPEN || !text) {
      return;
    }
    socket.send(JSON.stringify({ text }));
  }

  return (
    <main className="app-shell">
      <header className="site-header">
        <h1 className="brand-title">Krikbuzz Live</h1>
        <p className="brand-note">Phase 1 skeleton</p>
      </header>

      <section className="status-panel" aria-labelledby="status-heading">
        <h2 id="status-heading" className="panel-heading">
          Service checks
        </h2>

        <div className="status-row">
          <span className="status-label">API health (/api/health)</span>
          <span
            className={`status-badge ${
              healthState === 'ok'
                ? 'status-badge--ok'
                : healthState === 'error'
                  ? 'status-badge--error'
                  : ''
            }`}
            aria-live="polite"
          >
            {healthState === 'ok' ? 'OK' : healthState === 'error' ? 'Error' : 'Checking'}
          </span>
        </div>
        <p className="help-text">{healthDetail}</p>

        <div className="status-row">
          <span className="status-label">WebSocket (/ws?matchId=demo&amp;since=0)</span>
          <span
            className={`status-badge ${
              wsState === 'ok'
                ? 'status-badge--ok'
                : wsState === 'error'
                  ? 'status-badge--error'
                  : ''
            }`}
            aria-live="polite"
          >
            {wsState === 'ok' ? 'Connected' : wsState === 'error' ? 'Offline' : 'Connecting'}
          </span>
        </div>
        <p className="help-text">{wsDetail}</p>

        <form className="echo-form" onSubmit={handleSendEcho}>
          <label htmlFor="echo-input" className="status-label" style={{ width: '100%' }}>
            Test WebSocket echo
          </label>
          <input
            id="echo-input"
            className="echo-input"
            type="text"
            value={echoInput}
            onChange={(e) => setEchoInput(e.target.value)}
            placeholder="Type a message"
          />
          <button className="btn" type="submit" disabled={wsState !== 'ok'}>
            Send
          </button>
        </form>

        <pre className="echo-output" aria-live="polite">
          {lastEcho || 'Waiting for first WebSocket message...'}
        </pre>
      </section>
    </main>
  );
}
