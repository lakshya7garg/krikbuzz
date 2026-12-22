import type { ModerationSource } from '../models/ChatMessage.js';
import type { LLMProvider } from './llm/provider.js';

const LLM_MODERATION_TIMEOUT_MS = 2000;

// English, Hindi, and Hinglish abusive terms (checked after normalization for simple letter swaps)
const BLOCKED_WORDS = [
  // English
  'fuck',
  'fck',
  'fuk',
  'fucking',
  'shit',
  'bitch',
  'btch',
  'asshole',
  'bastard',
  'dickhead',
  'cunt',
  'whore',
  'slut',
  'motherfucker',
  'retard',
  'faggot',
  'nigger',
  'kill yourself',
  'kys',
  // Hindi / Hinglish (romanized)
  'bc',
  'mc',
  'bkl',
  'bsdk',
  'madarchod',
  'maadarchod',
  'behenchod',
  'bhenchod',
  'bhosdike',
  'bhosdi',
  'chutiya',
  'chutiye',
  'chut',
  'gandu',
  'gaandu',
  'gaand',
  'harami',
  'haraami',
  'kamina',
  'kamine',
  'kutta',
  'kutte',
  'kutti',
  'randi',
  'raandi',
  'lauda',
  'lavda',
  'loda',
  'lund',
  'jhant',
  'jhaant',
  'tatti',
  'ullu ka pattha',
  // Devanagari Hindi
  'मादरचोद',
  'बहनचोद',
  'चूतिया',
  'भोसड़ी',
  'गांडू',
  'हरामी',
  'रंडी',
  'लौड़ा',
];

function normalizeForFilter(input: string): string {
  const leetMapped = input
    .toLowerCase()
    .replace(/@/g, 'a')
    .replace(/4/g, 'a')
    .replace(/3/g, 'e')
    .replace(/[1!|]/g, 'i')
    .replace(/0/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/7/g, 't')
    .replace(/[*_.\-]+/g, '');

  // Collapse 3+ repeated letters (e.g. "fuuuuck" -> "fuuck", "shiiiit" -> "shiit")
  const collapsed = leetMapped.replace(/(.)\1{2,}/g, '$1$1');
  // Also compute single-collapsed form ("fuuuck" -> "fuck")
  return `${collapsed} ${leetMapped.replace(/(.)\1+/g, '$1')}`;
}

export function matchesLocalWordList(text: string): boolean {
  const lower = text.toLowerCase();
  const normalized = normalizeForFilter(text);

  for (const term of BLOCKED_WORDS) {
    if (/[^\x00-\x7F]/.test(term)) {
      if (lower.includes(term)) return true;
      continue;
    }

    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'i');
    if (regex.test(lower) || regex.test(normalized)) {
      return true;
    }
  }
  return false;
}

export interface ModerationResult {
  allowed: boolean;
  source: ModerationSource;
  reason?: string;
}

export async function moderateChatMessage(
  text: string,
  llm?: LLMProvider,
  hasLlmKey = false,
): Promise<ModerationResult> {
  if (matchesLocalWordList(text)) {
    return {
      allowed: false,
      source: 'word-list',
      reason: 'Message blocked by chat moderation.',
    };
  }

  if (!llm || !hasLlmKey) {
    return { allowed: true, source: 'word-list' };
  }

  try {
    let timer: NodeJS.Timeout | undefined;
    const verdict = await Promise.race([
      llm.moderateText(text),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('LLM moderation timeout')), LLM_MODERATION_TIMEOUT_MS);
      }),
    ]);
    if (timer) clearTimeout(timer);

    if (verdict.flagged) {
      return {
        allowed: false,
        source: 'llm',
        reason: verdict.reason || 'Message blocked by chat moderation.',
      };
    }

    return { allowed: true, source: 'both' };
  } catch {
    // LLM failed or timed out -> word list alone decides
    return { allowed: true, source: 'fallback' };
  }
}
