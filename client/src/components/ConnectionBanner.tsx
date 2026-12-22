import type { WsConnectionStatus } from '../lib/wsClient';

interface ConnectionBannerProps {
  status: WsConnectionStatus;
  onRetry: () => void;
}

export function ConnectionBanner({ status, onRetry }: ConnectionBannerProps) {
  if (status === 'open' || status === 'connecting') {
    return null;
  }

  const isError = status === 'error' || status === 'closed';
  return (
    <div
      className={`conn-banner ${isError ? 'conn-banner--error' : ''}`}
      role="status"
      aria-live="polite"
    >
      <span>
        {status === 'reconnecting'
          ? 'Connection lost. Reconnecting and catching up missed balls...'
          : 'Live stream disconnected.'}
      </span>
      <button type="button" className="btn btn--secondary" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}
