import { Schema, model, type Document, type Types } from 'mongoose';

export type ExtraType = 'none' | 'wide' | 'no-ball' | 'bye' | 'leg-bye';
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run-out' | 'stumped';
export type BallMoment = 'none' | 'four' | 'six' | 'wicket';
export type CommentaryStatus = 'template' | 'ai' | 'failed';

export interface BallExtras {
  type: ExtraType;
  runs: number;
}

export interface IBall {
  matchId: string;
  seq: number;
  cycle: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  label: string;
  scriptIndex: number;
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
  factsHash: string;
  templateLine: string;
  commentary: string;
  commentaryStatus: CommentaryStatus;
  createdAt: Date;
}

export interface BallDocument extends IBall, Document {
  _id: Types.ObjectId;
}

const BALL_RETENTION_SECONDS = 21600; // ~6 hours

const extrasSchema = new Schema<BallExtras>(
  {
    type: {
      type: String,
      enum: ['none', 'wide', 'no-ball', 'bye', 'leg-bye'],
      default: 'none',
      required: true,
    },
    runs: { type: Number, default: 0, min: 0, required: true },
  },
  { _id: false },
);

const ballSchema = new Schema<BallDocument>(
  {
    matchId: { type: String, required: true, trim: true },
    seq: { type: Number, required: true, min: 1 },
    cycle: { type: Number, required: true, min: 1 },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, required: true, min: 1, max: 20 },
    ballInOver: { type: Number, required: true, min: 1, max: 6 },
    label: { type: String, required: true },
    scriptIndex: { type: Number, required: true, min: 0 },
    isLegal: { type: Boolean, required: true },
    battingTeam: { type: String, required: true },
    bowlingTeam: { type: String, required: true },
    batter: { type: String, required: true },
    nonStriker: { type: String, required: true },
    bowler: { type: String, required: true },
    runsOffBat: { type: Number, required: true, min: 0, max: 6 },
    extras: { type: extrasSchema, required: true },
    totalRuns: { type: Number, required: true, min: 0 },
    isWicket: { type: Boolean, required: true },
    wicketType: {
      type: String,
      enum: ['bowled', 'caught', 'lbw', 'run-out', 'stumped', null],
      default: null,
    },
    dismissedPlayer: { type: String, default: null },
    fielder: { type: String, default: null },
    moment: {
      type: String,
      enum: ['none', 'four', 'six', 'wicket'],
      required: true,
    },
    factsHash: { type: String, required: true },
    templateLine: { type: String, required: true },
    commentary: { type: String, required: true },
    commentaryStatus: {
      type: String,
      enum: ['template', 'ai', 'failed'],
      default: 'template',
      required: true,
    },
    createdAt: { type: Date, default: Date.now, required: true },
  },
  { versionKey: false },
);

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, cycle: 1, innings: 1, over: 1, seq: 1 });
ballSchema.index({ matchId: 1, factsHash: 1 });
ballSchema.index({ createdAt: 1 }, { expireAfterSeconds: BALL_RETENTION_SECONDS });

export const Ball = model<BallDocument>('Ball', ballSchema, 'balls');
