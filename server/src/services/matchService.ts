import { deriveScoreboard, getOpenPredictionWindow, type Scoreboard } from '../domain/scoreboard.js';
import { HttpError } from '../middleware/errorHandler.js';
import { Ball, type IBall } from '../models/Ball.js';
import { InningsSummary } from '../models/InningsSummary.js';
import { Match, type IMatch } from '../models/Match.js';

export interface MatchSummaryResponse {
  matchId: string;
  title: string;
  teamA: IMatch['teamA'];
  teamB: IMatch['teamB'];
  oversLimit: number;
  status: IMatch['status'];
  currentCycle: number;
  lastSeq: number;
  scoreboard: Scoreboard;
}

export interface MatchStateResponse {
  match: {
    matchId: string;
    title: string;
    teamA: IMatch['teamA'];
    teamB: IMatch['teamB'];
    oversLimit: number;
    status: IMatch['status'];
  };
  cycle: number;
  lastPublishedSeq: number;
  scoreboard: Scoreboard;
  openPrediction: { innings: 1 | 2; over: number };
  summaries: unknown[];
}

export interface SerializedBall extends Omit<IBall, 'createdAt'> {
  type: 'ball';
  createdAt: string;
}

export interface BallsSinceResponse {
  balls: SerializedBall[];
  oldestRetainedSeq: number | null;
  truncated: boolean;
}

export function serializeBall(ball: IBall): SerializedBall {
  return {
    type: 'ball',
    matchId: ball.matchId,
    seq: ball.seq,
    cycle: ball.cycle,
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    label: ball.label,
    scriptIndex: ball.scriptIndex,
    isLegal: ball.isLegal,
    battingTeam: ball.battingTeam,
    bowlingTeam: ball.bowlingTeam,
    batter: ball.batter,
    nonStriker: ball.nonStriker,
    bowler: ball.bowler,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    totalRuns: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedPlayer: ball.dismissedPlayer,
    fielder: ball.fielder,
    moment: ball.moment,
    factsHash: ball.factsHash,
    templateLine: ball.templateLine,
    commentary: ball.commentary,
    commentaryStatus: ball.commentaryStatus,
    createdAt: ball.createdAt instanceof Date ? ball.createdAt.toISOString() : String(ball.createdAt),
  };
}

export async function listMatches(): Promise<MatchSummaryResponse[]> {
  const matches = await Match.find().sort({ createdAt: 1 }).lean();

  const results: MatchSummaryResponse[] = [];
  for (const match of matches) {
    const cycleBalls = await Ball.find({ matchId: match.matchId, cycle: match.currentCycle })
      .sort({ seq: 1 })
      .lean();
    const scoreboard = deriveScoreboard(cycleBalls, {
      oversLimit: match.oversLimit,
      defaultBattingTeam: match.teamA.shortName,
      defaultBowlingTeam: match.teamB.shortName,
    });

    results.push({
      matchId: match.matchId,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      oversLimit: match.oversLimit,
      status: match.status,
      currentCycle: match.currentCycle,
      lastSeq: match.lastSeq,
      scoreboard,
    });
  }

  return results;
}

export async function getMatchState(matchId: string): Promise<MatchStateResponse> {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    throw new HttpError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found.`);
  }

  const [cycleBalls, latestBall, summaries] = await Promise.all([
    Ball.find({ matchId, cycle: match.currentCycle }).sort({ seq: 1 }).lean(),
    Ball.findOne({ matchId }).sort({ seq: -1 }).select({ seq: 1 }).lean(),
    InningsSummary.find({ matchId, cycle: match.currentCycle }).sort({ innings: -1 }).lean(),
  ]);

  const scoreboard = deriveScoreboard(cycleBalls, {
    oversLimit: match.oversLimit,
    defaultBattingTeam: match.teamA.shortName,
    defaultBowlingTeam: match.teamB.shortName,
  });

  // Never use match.lastSeq as watermark; use the last actually saved/published ball's seq.
  const lastPublishedSeq = latestBall?.seq ?? 0;

  return {
    match: {
      matchId: match.matchId,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      oversLimit: match.oversLimit,
      status: match.status,
    },
    cycle: match.currentCycle,
    lastPublishedSeq,
    scoreboard,
    openPrediction: getOpenPredictionWindow(scoreboard, match.oversLimit, {
      closedInnings: match.closedInnings,
      closedThroughOver: match.closedThroughOver,
    }),
    summaries,
  };
}

export async function getBallsSince(matchId: string, since: number): Promise<BallsSinceResponse> {
  const exists = await Match.exists({ matchId });
  if (!exists) {
    throw new HttpError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found.`);
  }

  const [oldestBall, balls] = await Promise.all([
    Ball.findOne({ matchId }).sort({ seq: 1 }).select({ seq: 1 }).lean(),
    Ball.find({ matchId, seq: { $gt: since } }).sort({ seq: 1 }).lean(),
  ]);

  const oldestRetainedSeq = oldestBall?.seq ?? null;
  // Documented ~6h TTL limit: truncated if client requested before the oldest retained ball.
  const truncated = oldestRetainedSeq !== null && since < oldestRetainedSeq - 1;

  return {
    balls: balls.map((ball) => serializeBall(ball)),
    oldestRetainedSeq,
    truncated,
  };
}
