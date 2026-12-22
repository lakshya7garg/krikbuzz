import { Types } from 'mongoose';
import { getRunBucket, scorePredictionBucket } from '../domain/predictions.js';
import { deriveScoreboard, getOpenPredictionWindow } from '../domain/scoreboard.js';
import { HttpError } from '../middleware/errorHandler.js';
import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { Prediction, type PredictionBucket, type PredictionDocument } from '../models/Prediction.js';
import { User } from '../models/User.js';
import type { LeaderboardEntry } from '../ws/bus.js';

export interface SubmitPredictionInput {
  matchId: string;
  userId: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
}

export interface SerializedPrediction {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  status: 'pending' | 'scored' | 'void';
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: 10 | 3 | 0 | null;
  lockedAt: string | null;
  scoredAt: string | null;
  createdAt: string;
}

function serializePrediction(doc: PredictionDocument): SerializedPrediction {
  return {
    id: doc._id.toString(),
    matchId: doc.matchId,
    cycle: doc.cycle,
    innings: doc.innings,
    over: doc.over,
    bucket: doc.bucket,
    status: doc.status,
    actualRuns: doc.actualRuns,
    actualBucket: doc.actualBucket,
    points: doc.points,
    lockedAt: doc.lockedAt ? doc.lockedAt.toISOString() : null,
    scoredAt: doc.scoredAt ? doc.scoredAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString(),
  };
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

export async function submitPrediction(input: SubmitPredictionInput): Promise<SerializedPrediction> {
  const match = await Match.findOne({ matchId: input.matchId }).lean();
  if (!match) {
    throw new HttpError(404, 'MATCH_NOT_FOUND', `Match '${input.matchId}' not found.`);
  }

  if (input.over < 1 || input.over > match.oversLimit) {
    throw new HttpError(
      400,
      'INVALID_OVER',
      `Over must be between 1 and ${match.oversLimit}.`,
    );
  }

  const cycleBalls = await Ball.find({ matchId: input.matchId, cycle: match.currentCycle })
    .sort({ seq: 1 })
    .lean();
  const scoreboard = deriveScoreboard(cycleBalls, {
    oversLimit: match.oversLimit,
    defaultBattingTeam: match.teamA.shortName,
    defaultBowlingTeam: match.teamB.shortName,
  });

  const open = getOpenPredictionWindow(scoreboard, match.oversLimit, {
    closedInnings: match.closedInnings,
    closedThroughOver: match.closedThroughOver,
  });
  const targetCycle =
    scoreboard.isMatchComplete && open.innings === 1 && open.over === 1
      ? match.currentCycle + 1
      : match.currentCycle;

  // Enforce synchronous server close state for the target cycle
  if (targetCycle === match.currentCycle) {
    const closedInThisInnings =
      match.closedInnings === input.innings && input.over <= match.closedThroughOver;
    const closedEarlierInnings =
      match.closedInnings === 2 && input.innings === 1;

    if (closedInThisInnings || closedEarlierInnings) {
      throw new HttpError(
        409,
        'OVER_LOCKED',
        `Over ${input.over} (innings ${input.innings}) has already started or closed.`,
      );
    }
  }

  if (input.innings !== open.innings || input.over !== open.over) {
    throw new HttpError(
      409,
      'NOT_NEXT_OVER',
      `Predictions are only open for innings ${open.innings}, over ${open.over}.`,
    );
  }

  const user = await User.findById(input.userId).lean();
  if (!user) {
    throw new HttpError(401, 'UNAUTHORIZED', 'User account not found.');
  }

  try {
    const created = await Prediction.create({
      matchId: input.matchId,
      cycle: targetCycle,
      innings: input.innings,
      over: input.over,
      userId: new Types.ObjectId(input.userId),
      userName: user.name,
      bucket: input.bucket,
      status: 'pending',
    });

    return serializePrediction(created);
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      throw new HttpError(
        409,
        'DUPLICATE_PREDICTION',
        `You already submitted a prediction for innings ${input.innings}, over ${input.over}.`,
      );
    }
    throw err;
  }
}

export async function lockOverPredictions(
  matchId: string,
  cycle: number,
  innings: 1 | 2,
  over: number,
  lockedAt: Date,
): Promise<void> {
  await Prediction.updateMany(
    { matchId, cycle, innings, over, lockedAt: null },
    { $set: { lockedAt } },
  );
}

/**
 * Idempotently settles pending predictions for a completed over,
 * and voids pending predictions for unbowled overs if the innings ended early.
 */
export async function settleOverPredictions(
  matchId: string,
  cycle: number,
  innings: 1 | 2,
  over: number,
  isEndOfInnings: boolean,
): Promise<{ actualRuns: number; actualBucket: PredictionBucket }> {
  const overBalls = await Ball.find({ matchId, cycle, innings, over }).lean();
  const actualRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
  const actualBucket = getRunBucket(actualRuns);
  const scoredAt = new Date();

  const pending = await Prediction.find({
    matchId,
    cycle,
    innings,
    over,
    status: 'pending',
  });

  if (pending.length > 0) {
    const ops = pending.map((pred) => ({
      updateOne: {
        filter: { _id: pred._id, status: 'pending' },
        update: {
          $set: {
            status: 'scored' as const,
            actualRuns,
            actualBucket,
            points: scorePredictionBucket(pred.bucket, actualBucket),
            scoredAt,
          },
        },
      },
    }));
    await Prediction.bulkWrite(ops);
  }

  if (isEndOfInnings) {
    await Prediction.updateMany(
      {
        matchId,
        cycle,
        innings,
        over: { $gt: over },
        status: 'pending',
      },
      {
        $set: {
          status: 'void',
          actualRuns: null,
          actualBucket: null,
          points: null,
          scoredAt,
        },
      },
    );
  }

  return { actualRuns, actualBucket };
}

export async function getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
  const exists = await Match.exists({ matchId });
  if (!exists) {
    throw new HttpError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found.`);
  }

  const rows = await Prediction.aggregate<{
    _id: Types.ObjectId;
    name: string;
    points: number;
    predictions: number;
    exactHits: number;
    nearHits: number;
  }>([
    { $match: { matchId, status: 'scored' } },
    {
      $group: {
        _id: '$userId',
        name: { $last: '$userName' },
        points: { $sum: '$points' },
        predictions: { $sum: 1 },
        exactHits: { $sum: { $cond: [{ $eq: ['$points', 10] }, 1, 0] } },
        nearHits: { $sum: { $cond: [{ $eq: ['$points', 3] }, 1, 0] } },
      },
    },
    {
      // Stable tie-break: points desc, exactHits desc, nearHits desc, predictions asc, name asc, userId asc
      $sort: {
        points: -1,
        exactHits: -1,
        nearHits: -1,
        predictions: 1,
        name: 1,
        _id: 1,
      },
    },
  ]);

  return rows.map((row, idx) => ({
    rank: idx + 1,
    userId: row._id.toString(),
    name: row.name,
    points: row.points,
    predictions: row.predictions,
    exactHits: row.exactHits,
    nearHits: row.nearHits,
  }));
}

export async function getMyPredictions(
  matchId: string,
  userId: string,
): Promise<{ cycle: number; predictions: SerializedPrediction[] }> {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    throw new HttpError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found.`);
  }

  const docs = await Prediction.find({
    matchId,
    userId: new Types.ObjectId(userId),
  })
    .sort({ cycle: -1, innings: -1, over: -1 })
    .limit(50);

  return {
    cycle: match.currentCycle,
    predictions: docs.map(serializePrediction),
  };
}
