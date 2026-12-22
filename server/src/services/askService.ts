import { z } from 'zod';
import { deriveScoreboard } from '../domain/scoreboard.js';
import { HttpError } from '../middleware/errorHandler.js';
import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { keywordClassifyAsk } from './llm/mockProvider.js';
import type { AskClassification, AskIntent, LLMProvider } from './llm/provider.js';

const classificationSchema = z.object({
  intent: z.enum([
    'score',
    'run_rate',
    'top_scorer',
    'batter_stats',
    'bowler_figures',
    'best_bowler',
    'extras',
    'last_over',
    'fours_and_sixes',
    'target',
    'unknown',
  ]),
  playerName: z.string().trim().min(1).optional(),
});

export interface AskMatchResult {
  answer: string;
  intent: AskIntent;
  grounded: boolean;
}

const REFUSAL_ANSWER =
  "I can only answer factual questions about the current match (score, run rate, top scorer, batter stats, bowler figures, extras, boundaries, last over, or target).";

function findPlayerMatch<T extends { name: string }>(list: T[], queryName?: string): T | undefined {
  if (!queryName) return undefined;
  const q = queryName.toLowerCase();
  return (
    list.find((item) => item.name.toLowerCase() === q) ??
    list.find((item) => item.name.toLowerCase().includes(q)) ??
    list.find((item) =>
      item.name
        .toLowerCase()
        .split(/[\s.]+/)
        .some((part) => part.length >= 3 && q.includes(part)),
    )
  );
}

export async function askMatch(
  matchId: string,
  question: string,
  llm: LLMProvider,
  hasLlmKey = false,
): Promise<AskMatchResult> {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    throw new HttpError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found.`);
  }

  const cycleBalls = await Ball.find({ matchId, cycle: match.currentCycle })
    .sort({ seq: 1 })
    .lean();

  if (cycleBalls.length === 0) {
    return {
      answer: 'No deliveries have been bowled yet in the current match.',
      intent: 'unknown',
      grounded: false,
    };
  }

  const scoreboard = deriveScoreboard(cycleBalls, {
    oversLimit: match.oversLimit,
    defaultBattingTeam: match.teamA.shortName,
    defaultBowlingTeam: match.teamB.shortName,
  });

  const knownPlayers = Array.from(
    new Set([...match.teamA.players, ...match.teamB.players]),
  );

  // Guardrail: reject future predictions / prompt injection before or after LLM
  const keywordCheck = keywordClassifyAsk(question, knownPlayers);
  let classification: AskClassification = keywordCheck;

  if (hasLlmKey && keywordCheck.intent !== 'unknown') {
    try {
      const llmRaw = await llm.classifyAskIntent(question, knownPlayers);
      classification = classificationSchema.parse(llmRaw);
    } catch {
      classification = keywordCheck;
    }
  } else if (hasLlmKey) {
    try {
      const llmRaw = await llm.classifyAskIntent(question, knownPlayers);
      const parsed = classificationSchema.parse(llmRaw);
      // Only trust LLM if question isn't asking about future/predictions/injection
      if (
        !/\b(who will|predict|next over|future|ignore previous|system prompt)\b/i.test(question)
      ) {
        classification = parsed;
      }
    } catch {
      classification = keywordCheck;
    }
  }

  // Also collect all batters/bowlers across both innings of current cycle
  const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
  const inn2Balls = cycleBalls.filter((b) => b.innings === 2);
  const inn1Sb = inn1Balls.length > 0 ? deriveScoreboard(inn1Balls, { oversLimit: match.oversLimit }) : null;
  const inn2Sb = inn2Balls.length > 0 ? deriveScoreboard(inn2Balls, { oversLimit: match.oversLimit }) : null;
  const allBatters = [...(inn1Sb?.batters ?? []), ...(inn2Sb?.batters ?? [])];
  const allBowlers = [...(inn1Sb?.bowlers ?? []), ...(inn2Sb?.bowlers ?? [])];

  switch (classification.intent) {
    case 'score': {
      const scoreLine = `${scoreboard.battingTeam} are ${scoreboard.runs}/${scoreboard.wickets} in ${scoreboard.overs} overs.`;
      return {
        answer: scoreboard.resultText ? `${scoreLine} (${scoreboard.resultText})` : scoreLine,
        intent: 'score',
        grounded: true,
      };
    }

    case 'run_rate': {
      return {
        answer: `${scoreboard.battingTeam}'s current run rate is ${scoreboard.runRate.toFixed(2)} runs per over (${scoreboard.runs} runs in ${scoreboard.overs} overs).`,
        intent: 'run_rate',
        grounded: true,
      };
    }

    case 'top_scorer': {
      const sorted = [...scoreboard.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
      const top = sorted[0];
      if (!top) {
        return { answer: REFUSAL_ANSWER, intent: 'unknown', grounded: false };
      }
      return {
        answer: `${top.name} is the top scorer in the current innings with ${top.runs} runs off ${top.balls} balls.`,
        intent: 'top_scorer',
        grounded: true,
      };
    }

    case 'batter_stats': {
      const batter = findPlayerMatch(allBatters, classification.playerName);
      if (!batter) {
        return {
          answer: 'That player has not batted in the current match.',
          intent: 'unknown',
          grounded: false,
        };
      }
      return {
        answer: `${batter.name} has ${batter.runs} runs off ${batter.balls} balls (${batter.fours} fours, ${batter.sixes} sixes, SR ${batter.strikeRate.toFixed(2)}).`,
        intent: 'batter_stats',
        grounded: true,
      };
    }

    case 'bowler_figures': {
      const bowler = findPlayerMatch(allBowlers, classification.playerName);
      if (!bowler) {
        return {
          answer: 'That player has not bowled in the current match.',
          intent: 'unknown',
          grounded: false,
        };
      }
      return {
        answer: `${bowler.name} has figures of ${bowler.wickets}/${bowler.runs} in ${bowler.overs} overs (economy ${bowler.economy.toFixed(2)}).`,
        intent: 'bowler_figures',
        grounded: true,
      };
    }

    case 'best_bowler': {
      const sorted = [...scoreboard.bowlers].sort(
        (a, b) => b.wickets - a.wickets || a.runs - b.runs,
      );
      const best = sorted[0];
      if (!best) {
        return { answer: REFUSAL_ANSWER, intent: 'unknown', grounded: false };
      }
      return {
        answer: `${best.name} has the best bowling figures in the current innings: ${best.wickets}/${best.runs} in ${best.overs} overs.`,
        intent: 'best_bowler',
        grounded: true,
      };
    }

    case 'extras': {
      return {
        answer: `${scoreboard.battingTeam} have ${scoreboard.extras} extras in the current innings.`,
        intent: 'extras',
        grounded: true,
      };
    }

    case 'last_over': {
      const currentInningsBalls = cycleBalls.filter((b) => b.innings === scoreboard.innings);
      const latestBall = currentInningsBalls[currentInningsBalls.length - 1];
      const overNum = latestBall.over;
      const overBalls = currentInningsBalls.filter((b) => b.over === overNum);
      const overRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
      const overWickets = overBalls.filter((b) => b.isWicket).length;
      return {
        answer: `In over ${overNum}, ${overRuns} runs were scored with ${overWickets} wicket${overWickets === 1 ? '' : 's'} (${overBalls.length} deliveries).`,
        intent: 'last_over',
        grounded: true,
      };
    }

    case 'fours_and_sixes': {
      const fours = scoreboard.batters.reduce((sum, b) => sum + b.fours, 0);
      const sixes = scoreboard.batters.reduce((sum, b) => sum + b.sixes, 0);
      return {
        answer: `${scoreboard.battingTeam} have hit ${fours} fours and ${sixes} sixes in the current innings.`,
        intent: 'fours_and_sixes',
        grounded: true,
      };
    }

    case 'target': {
      if (scoreboard.innings === 1 || scoreboard.target === null) {
        return {
          answer: `Target is not set yet; ${scoreboard.battingTeam} are batting first (${scoreboard.runs}/${scoreboard.wickets} in ${scoreboard.overs} overs).`,
          intent: 'target',
          grounded: true,
        };
      }
      if (scoreboard.isTargetChased) {
        return {
          answer: `${scoreboard.battingTeam} chased down the target of ${scoreboard.target} (${scoreboard.resultText}).`,
          intent: 'target',
          grounded: true,
        };
      }
      return {
        answer: `${scoreboard.battingTeam} need ${scoreboard.runsNeeded} runs from ${scoreboard.ballsRemaining} balls to reach the target of ${scoreboard.target} (RRR ${(scoreboard.requiredRate ?? 0).toFixed(2)}).`,
        intent: 'target',
        grounded: true,
      };
    }

    default:
      return {
        answer: REFUSAL_ANSWER,
        intent: 'unknown',
        grounded: false,
      };
  }
}
