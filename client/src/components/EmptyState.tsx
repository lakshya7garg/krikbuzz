interface EmptyStateProps {
  kind: 'loading' | 'empty' | 'error';
  title: string;
  detail?: string;
  onRetry?: () => void;
}

export function EmptyState({ kind, title, detail, onRetry }: EmptyStateProps) {
  if (kind === 'loading') {
    return (
      <div className="state-box" aria-busy="true" aria-label={title}>
        <div className="skeleton-line" style={{ width: '65%' }} />
        <div className="skeleton-line" />
        <div className="skeleton-line" style={{ width: '80%' }} />
      </div>
    );
  }

  return (
    <div className="state-box" role={kind === 'error' ? 'alert' : 'status'}>
      <strong>{title}</strong>
      {detail && <span>{detail}</span>}
      {onRetry && (
        <button type="button" className="btn btn--secondary" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}
