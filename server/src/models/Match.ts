import { Schema, model, type Document, type Types } from 'mongoose';

export interface TeamInfo {
  name: string;
  shortName: string;
  players: string[];
}

export type MatchStatus = 'live' | 'scheduled' | 'completed';

export interface IMatch {
  matchId: string;
  title: string;
  teamA: TeamInfo;
  teamB: TeamInfo;
  oversLimit: number;
  status: MatchStatus;
  currentCycle: number;
  lastSeq: number;
  currentInnings: 1 | 2;
  scriptCursor: number;
  closedInnings: 1 | 2;
  closedThroughOver: number;
  ballIntervalMs: number;
  seed: number;
  updatedAt: Date;
  createdAt: Date;
}

export interface MatchDocument extends IMatch, Document {
  _id: Types.ObjectId;
}

const teamSchema = new Schema<TeamInfo>(
  {
    name: { type: String, required: true, trim: true },
    shortName: { type: String, required: true, trim: true },
    players: { type: [String], required: true },
  },
  { _id: false },
);

const matchSchema = new Schema<MatchDocument>(
  {
    matchId: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    teamA: { type: teamSchema, required: true },
    teamB: { type: teamSchema, required: true },
    oversLimit: { type: Number, default: 20, required: true },
    status: {
      type: String,
      enum: ['live', 'scheduled', 'completed'],
      default: 'live',
      required: true,
    },
    currentCycle: { type: Number, default: 1, min: 1, required: true },
    // Atomically $inc'd before ball save; never resets; NEVER use as WS watermark.
    lastSeq: { type: Number, default: 0, min: 0, required: true },
    currentInnings: { type: Number, enum: [1, 2], default: 1, required: true },
    scriptCursor: { type: Number, default: 0, min: 0, required: true },
    // Prediction closing hook (updated synchronously in Phase 6 before ball save/broadcast).
    closedInnings: { type: Number, enum: [1, 2], default: 1, required: true },
    closedThroughOver: { type: Number, default: 0, min: 0, max: 20, required: true },
    ballIntervalMs: { type: Number, default: 2500, min: 500, required: true },
    seed: { type: Number, required: true },
    updatedAt: { type: Date, default: Date.now, required: true },
    createdAt: { type: Date, default: Date.now, required: true },
  },
  { versionKey: false },
);

matchSchema.index({ matchId: 1 }, { unique: true });

export const Match = model<MatchDocument>('Match', matchSchema, 'matches');
