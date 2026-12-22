import { Schema, model, type HydratedDocument } from 'mongoose';

export interface ICommentaryCache {
  factsHash: string;
  text: string;
  provider: string;
  model: string;
  createdAt: Date;
  lastUsedAt: Date;
}

export type CommentaryCacheDocument = HydratedDocument<ICommentaryCache>;

const commentaryCacheSchema = new Schema<ICommentaryCache>(
  {
    factsHash: { type: String, required: true, trim: true },
    text: { type: String, required: true, maxlength: 220 },
    provider: { type: String, required: true },
    model: { type: String, required: true },
    createdAt: { type: Date, default: Date.now, required: true },
    lastUsedAt: { type: Date, default: Date.now, required: true },
  },
  { versionKey: false },
);

commentaryCacheSchema.index({ factsHash: 1 }, { unique: true });

export const CommentaryCache = model<ICommentaryCache>(
  'CommentaryCache',
  commentaryCacheSchema,
  'commentarycaches',
);
