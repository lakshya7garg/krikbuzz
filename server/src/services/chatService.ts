import { Types } from 'mongoose';
import { HttpError } from '../middleware/errorHandler.js';
import { ChatMessage } from '../models/ChatMessage.js';
import { Match } from '../models/Match.js';
import { User } from '../models/User.js';
import type { MatchBus } from '../ws/bus.js';
import type { LLMProvider } from './llm/provider.js';
import { moderateChatMessage } from './moderationService.js';

export interface SerializedChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface PostChatInput {
  matchId: string;
  userId: string;
  text: string;
  bus: MatchBus;
  llm?: LLMProvider;
  hasLlmKey?: boolean;
}

/** Reject raw HTML tags so chat remains strictly plain text. */
function sanitizePlainText(raw: string): string {
  const trimmed = raw.trim();
  if (/<\/?[a-z][\s\S]*>/i.test(trimmed)) {
    throw new HttpError(400, 'PLAIN_TEXT_ONLY', 'HTML tags are not allowed in chat messages.');
  }
  return trimmed;
}

export async function postChatMessage(input: PostChatInput): Promise<SerializedChatMessage> {
  const match = await Match.findOne({ matchId: input.matchId }).lean();
  if (!match) {
    throw new HttpError(404, 'MATCH_NOT_FOUND', `Match '${input.matchId}' not found.`);
  }

  const text = sanitizePlainText(input.text);
  if (!text || text.length > 300) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Chat message must be 1 to 300 characters.');
  }

  const user = await User.findById(input.userId).lean();
  if (!user) {
    throw new HttpError(401, 'UNAUTHORIZED', 'User account not found.');
  }

  const mod = await moderateChatMessage(text, input.llm, input.hasLlmKey);
  if (!mod.allowed) {
    throw new HttpError(422, 'MODERATION_BLOCKED', mod.reason ?? 'Message blocked by moderation.');
  }

  const doc = await ChatMessage.create({
    matchId: input.matchId,
    cycle: match.currentCycle,
    userId: new Types.ObjectId(input.userId),
    userName: user.name,
    text,
    moderationSource: mod.source,
  });

  const serialized: SerializedChatMessage = {
    id: doc._id.toString(),
    matchId: doc.matchId,
    userId: doc.userId.toString(),
    userName: doc.userName,
    text: doc.text,
    createdAt: doc.createdAt.toISOString(),
  };

  input.bus.publish(input.matchId, {
    type: 'chat',
    ...serialized,
  });

  return serialized;
}

export async function getRecentChat(
  matchId: string,
  limit = 50,
): Promise<SerializedChatMessage[]> {
  const exists = await Match.exists({ matchId });
  if (!exists) {
    throw new HttpError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found.`);
  }

  const docs = await ChatMessage.find({ matchId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  // Return chronological order (oldest -> newest) for display
  return docs.reverse().map((doc) => ({
    id: doc._id.toString(),
    matchId: doc.matchId,
    userId: doc.userId.toString(),
    userName: doc.userName,
    text: doc.text,
    createdAt: doc.createdAt.toISOString(),
  }));
}
