import { Schema, model, type Document, type Types } from 'mongoose';

export type ModerationSource = 'word-list' | 'llm' | 'both' | 'fallback';

export interface IChatMessage {
  matchId: string;
  cycle: number;
  userId: Types.ObjectId;
  userName: string;
  text: string;
  moderationSource: ModerationSource;
  createdAt: Date;
}

export interface ChatMessageDocument extends IChatMessage, Document {
  _id: Types.ObjectId;
}

const chatMessageSchema = new Schema<ChatMessageDocument>(
  {
    matchId: { type: String, required: true, trim: true },
    cycle: { type: Number, required: true, min: 1 },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    userName: { type: String, required: true, trim: true },
    text: { type: String, required: true, trim: true, minlength: 1, maxlength: 300 },
    moderationSource: {
      type: String,
      enum: ['word-list', 'llm', 'both', 'fallback'],
      required: true,
    },
    createdAt: { type: Date, default: Date.now, required: true },
  },
  { versionKey: false },
);

chatMessageSchema.index({ matchId: 1, createdAt: -1 });
chatMessageSchema.index({ userId: 1, createdAt: -1 });

export const ChatMessage = model<ChatMessageDocument>(
  'ChatMessage',
  chatMessageSchema,
  'chatmessages',
);
