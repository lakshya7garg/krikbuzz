import type { Scoreboard } from '../domain/scoreboard.js';
import type { BallExtras, BallMoment, CommentaryStatus, WicketType } from '../models/Ball.js';

export interface BallBroadcastEvent {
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
  extras: BallExtras;
  totalRuns: number;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  fielder: string | null;
  moment: BallMoment;
  templateLine: string;
  commentary: string;
  commentaryStatus: CommentaryStatus;
  isReplay: boolean;
  scoreboard: Scoreboard;
  createdAt: string;
}

export interface CommentaryBroadcastEvent {
  type: 'commentary';
  matchId: string;
  seq: number;
  cycle: number;
  text: string;
  cached: boolean;
}

export interface PredictionLockedEvent {
  type: 'prediction_locked';
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  lockedAt: string;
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

export interface LeaderboardBroadcastEvent {
  type: 'leaderboard';
  matchId: string;
  scope: 'all_cycles';
  settledOver: {
    cycle: number;
    innings: 1 | 2;
    over: number;
    actualRuns: number | null;
    actualBucket: string | null;
  };
  leaderboard: LeaderboardEntry[];
}

export interface ChatBroadcastEvent {
  type: 'chat';
  matchId: string;
  id: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface InningsSummaryBroadcastEvent {
  type: 'innings_summary';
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

export interface CycleStartedEvent {
  type: 'cycle_started';
  matchId: string;
  cycle: number;
  firstSeq: number;
}

export type MatchBusEvent =
  | BallBroadcastEvent
  | CommentaryBroadcastEvent
  | PredictionLockedEvent
  | LeaderboardBroadcastEvent
  | ChatBroadcastEvent
  | InningsSummaryBroadcastEvent
  | CycleStartedEvent;

export type MatchBusHandler = (event: MatchBusEvent) => void;

export interface MatchBus {
  publish(matchId: string, event: MatchBusEvent): void;
  subscribe(matchId: string, handler: MatchBusHandler): () => void;
}

/**
 * Single-instance in-memory event bus.
 * Can be swapped for a Redis pub/sub implementation behind the same MatchBus interface.
 */
export class InProcessBus implements MatchBus {
  private readonly rooms = new Map<string, Set<MatchBusHandler>>();

  publish(matchId: string, event: MatchBusEvent): void {
    const handlers = this.rooms.get(matchId);
    if (!handlers || handlers.size === 0) {
      return;
    }
    for (const handler of handlers) {
      try {
        handler(event);
      } catch (err) {
        console.error(`[bus] Subscriber error for matchId=${matchId}:`, err);
      }
    }
  }

  subscribe(matchId: string, handler: MatchBusHandler): () => void {
    let handlers = this.rooms.get(matchId);
    if (!handlers) {
      handlers = new Set();
      this.rooms.set(matchId, handlers);
    }
    handlers.add(handler);

    return () => {
      const current = this.rooms.get(matchId);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.rooms.delete(matchId);
      }
    };
  }
}
