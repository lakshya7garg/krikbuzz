interface OverStripProps {
  overNumber: number;
  tokens: string[];
}

function getPillClass(token: string): string {
  if (token.startsWith('W') && token !== 'Wd' && !token.startsWith('Wd+')) {
    return 'over-pill over-pill--wicket';
  }
  if (token === '4' || token.endsWith('+4')) {
    return 'over-pill over-pill--four';
  }
  if (token === '6' || token.endsWith('+6')) {
    return 'over-pill over-pill--six';
  }
  if (token.startsWith('Wd') || token.startsWith('Nb') || token.startsWith('B') || token.startsWith('LB')) {
    return 'over-pill over-pill--extra';
  }
  return 'over-pill';
}

export function OverStrip({ overNumber, tokens }: OverStripProps) {
  return (
    <div className="over-strip" aria-label={`Over ${overNumber} deliveries`}>
      <span className="over-strip-label">Over {overNumber}:</span>
      <div className="over-strip-balls">
        {tokens.length === 0 ? (
          <span className="over-pill">-</span>
        ) : (
          tokens.map((tok, idx) => (
            <span key={`${overNumber}-${idx}-${tok}`} className={getPillClass(tok)}>
              {tok}
            </span>
          ))
        )}
      </div>
    </div>
  );
}
