import { Schema, model, type Document, type Types } from 'mongoose';

export type PredictionBucket = '0-5' | '6-10' | '11+';
export type PredictionStatus = 'pending' | 'scored' | 'void';

export interface IPrediction {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  userId: Types.ObjectId;
  userName: string;
  bucket: PredictionBucket;
  status: PredictionStatus;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: 10 | 3 | 0 | null;
  lockedAt: Date | null;
  scoredAt: Date | null;
  createdAt: Date;
}

export interface PredictionDocument extends IPrediction, Document {
  _id: Types.ObjectId;
}

const predictionSchema = new Schema<PredictionDocument>(
  {
    matchId: { type: String, required: true, trim: true },
    cycle: { type: Number, required: true, min: 1 },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, required: true, min: 1, max: 20 },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    userName: { type: String, required: true, trim: true },
    bucket: { type: String, enum: ['0-5', '6-10', '11+'], required: true },
    status: {
      type: String,
      enum: ['pending', 'scored', 'void'],
      default: 'pending',
      required: true,
    },
    actualRuns: { type: Number, default: null },
    actualBucket: { type: String, enum: ['0-5', '6-10', '11+', null], default: null },
    points: { type: Number, enum: [10, 3, 0, null], default: null },
    lockedAt: { type: Date, default: null },
    scoredAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now, required: true },
  },
  { versionKey: false },
);

predictionSchema.index({ matchId: 1, cycle: 1, innings: 1, over: 1, userId: 1 }, { unique: true });
predictionSchema.index({ matchId: 1, cycle: 1, innings: 1, over: 1, status: 1 });
predictionSchema.index({ matchId: 1, status: 1, userId: 1 });

export const Prediction = model<PredictionDocument>('Prediction', predictionSchema, 'predictions');
