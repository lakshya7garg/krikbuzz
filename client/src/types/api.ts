export type UserRole = 'fan' | 'admin';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export type BallMoment = 'none' | 'four' | 'six' | 'wicket';
export type ExtraType = 'none' | 'wide' | 'no-ball' | 'bye' | 'leg-bye';
export type PredictionBucket = '0-5' | '6-10' | '11+';
export type PredictionStatus = 'pending' | 'scored' | 'void';

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
}

export interface InningsSnapshot {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
}

export interface Scoreboard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  target: number | null;
  requiredRate: number | null;
  runsNeeded: number | null;
  ballsRemaining: number | null;
  isAllOut: boolean;
  isTargetChased: boolean;
  isInningsComplete: boolean;
  isMatchComplete: boolean;
  resultText: string | null;
  striker: string | null;
  nonStriker: string | null;
  currentBowler: string | null;
  overStrip: string[];
  currentOverNumber: number;
  batters: BatterStats[];
  bowlers: BowlerStats[];
  innings1: InningsSnapshot | null;
}

export interface BallItem {
  type: 'ball';
  matchId: string;
  seq: number;
  cycle: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  label: string;
  isLegal: boolean;
  battingTeam: string;
  bowlingTeam: string;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsOffBat: number;
  extras: { type: ExtraType; runs: number };
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
  fielder?: string | null;
  moment: BallMoment;
  templateLine: string;
  commentary: string;
  commentaryStatus: 'template' | 'ai' | 'failed';
  isReplay?: boolean;
  scoreboard?: Scoreboard;
  createdAt: string;
}

export interface MatchInfo {
  matchId: string;
  title: string;
  teamA: { name: string; shortName: string; players: string[] };
  teamB: { name: string; shortName: string; players: string[] };
  oversLimit: number;
  status: 'live' | 'scheduled' | 'completed';
}

export interface InningsSummaryItem {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  highlights: string[];
  snapshot: {
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
  };
}

export interface MatchStateResponse {
  match: MatchInfo;
  cycle: number;
  lastPublishedSeq: number;
  scoreboard: Scoreboard;
  openPrediction: { innings: 1 | 2; over: number };
  summaries: InningsSummaryItem[];
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictions: number;
  exactHits: number;
  nearHits: number;
}

export interface PredictionItem {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: 10 | 3 | 0 | null;
  lockedAt: string | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface ChatMessageItem {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export type WsServerMessage =
  | BallItem
  | { type: 'commentary'; matchId: string; seq: number; cycle: number; text: string; cached: boolean }
  | {
      type: 'replay_complete';
      matchId: string;
      fromSeq: number;
      lastSeq: number;
      replayedCount: number;
      oldestRetainedSeq: number | null;
      truncated: boolean;
    }
  | {
      type: 'scoreboard';
      matchId: string;
      cycle: number;
      lastSeq: number;
      scoreboard: Scoreboard;
      openPrediction: { innings: 1 | 2; over: number };
    }
  | { type: 'prediction_locked'; matchId: string; cycle: number; innings: 1 | 2; over: number; lockedAt: string }
  | {
      type: 'leaderboard';
      matchId: string;
      scope: 'all_cycles';
      settledOver: { cycle: number; innings: 1 | 2; over: number; actualRuns: number | null; actualBucket: string | null };
      leaderboard: LeaderboardEntry[];
    }
  | ({ type: 'chat' } & ChatMessageItem)
  | ({ type: 'innings_summary' } & InningsSummaryItem)
  | { type: 'cycle_started'; matchId: string; cycle: number; firstSeq: number }
  | { type: 'pong'; ts: string }
  | { type: 'error'; code: string; message: string };
