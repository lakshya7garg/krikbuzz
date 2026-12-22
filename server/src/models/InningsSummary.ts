import { Schema, model, type Document, type Types } from 'mongoose';

export interface IInningsSummary {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  highlights: string[];
  snapshot: {
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    topBatter: string | null;
    topBowler: string | null;
  };
  provider: string;
  createdAt: Date;
}

export interface InningsSummaryDocument extends IInningsSummary, Document {
  _id: Types.ObjectId;
}

const inningsSummarySchema = new Schema<InningsSummaryDocument>(
  {
    matchId: { type: String, required: true, trim: true },
    cycle: { type: Number, required: true, min: 1 },
    innings: { type: Number, enum: [1, 2], required: true },
    highlights: {
      type: [String],
      required: true,
      validate: {
        validator: (arr: string[]) => arr.length === 3,
        message: 'Innings summary must contain exactly 3 highlights.',
      },
    },
    snapshot: {
      runs: { type: Number, required: true },
      wickets: { type: Number, required: true },
      overs: { type: String, required: true },
      runRate: { type: Number, required: true },
      topBatter: { type: String, default: null },
      topBowler: { type: String, default: null },
    },
    provider: { type: String, required: true },
    createdAt: { type: Date, default: Date.now, required: true },
  },
  { versionKey: false },
);

inningsSummarySchema.index({ matchId: 1, cycle: 1, innings: 1 }, { unique: true });

export const InningsSummary = model<InningsSummaryDocument>(
  'InningsSummary',
  inningsSummarySchema,
  'inningssummaries',
);
