import { buildTemplateLine, type BallFactsInput } from '../../domain/ballFacts.js';
import type { AskClassification, InningsStatsForSummary, LLMProvider } from './provider.js';

export function keywordClassifyAsk(question: string, playerNames: string[]): AskClassification {
  const q = question.toLowerCase();

  // Future predictions / unanswerable / prompt injection -> unknown
  if (
    /\b(who will win|will .* win|predict|next over|future|tomorrow|yesterday|weather|toss|ignore previous|system prompt|reveal)\b/i.test(
      q,
    )
  ) {
    return { intent: 'unknown' };
  }

  const matchedPlayer = playerNames.find((p) => {
    const parts = p.toLowerCase().split(/[\s.]+/).filter((x) => x.length >= 3);
    return q.includes(p.toLowerCase()) || parts.some((part) => q.includes(part));
  });

  if (/\b(top scorer|highest scorer|most runs|leading run)\b/i.test(q)) {
    return { intent: 'top_scorer' };
  }
  if (/\b(best bowler|most wickets|leading wicket|top bowler)\b/i.test(q)) {
    return { intent: 'best_bowler' };
  }
  if (/\b(run rate|crr|scoring rate)\b/i.test(q)) {
    return { intent: 'run_rate' };
  }
  if (/\b(target|required rate|rrr|need to win|runs needed)\b/i.test(q)) {
    return { intent: 'target' };
  }
  if (/\b(extras|wides|no-ball|noball|byes)\b/i.test(q)) {
    return { intent: 'extras' };
  }
  if (/\b(last over|previous over|recent over)\b/i.test(q)) {
    return { intent: 'last_over' };
  }
  if (/\b(fours|sixes|boundaries|how many 4|how many 6)\b/i.test(q)) {
    return { intent: 'fours_and_sixes' };
  }
  if (matchedPlayer) {
    if (/\b(bowl|bowling|wickets|economy|figures|overs)\b/i.test(q)) {
      return { intent: 'bowler_figures', playerName: matchedPlayer };
    }
    return { intent: 'batter_stats', playerName: matchedPlayer };
  }
  // Question asking about an unknown player's runs/stats (e.g. "How many runs did Virat Kohli score?")
  if (/\b(did|has)\s+[a-z]+\b.*\b(score|runs|wickets|take|bowl|stats|figures)\b/i.test(q)) {
    return { intent: 'unknown' };
  }
  if (/\b(score|wickets|overs|how many runs)\b/i.test(q)) {
    return { intent: 'score' };
  }
  // Question asking about an unknown player's stats
  if (/\b(stats|runs|wickets|figures|how did)\b/i.test(q)) {
    return { intent: 'unknown' };
  }

  return { intent: 'unknown' };
}

export class MockLLMProvider implements LLMProvider {
  readonly name = 'mock';
  readonly model = 'deterministic-template-v1';

  async generateCommentary(facts: BallFactsInput): Promise<string> {
    return buildTemplateLine(facts);
  }

  async classifyAskIntent(question: string, playerNames: string[]): Promise<AskClassification> {
    return keywordClassifyAsk(question, playerNames);
  }

  async moderateText(_text: string): Promise<{ flagged: boolean }> {
    return { flagged: false };
  }

  async generateInningsSummary(stats: InningsStatsForSummary): Promise<string[]> {
    const line1 = `${stats.battingTeam} finished innings ${stats.innings} at ${stats.runs}/${stats.wickets} in ${stats.overs} overs (RR ${stats.runRate}).`;
    const line2 = stats.topBatter
      ? `${stats.topBatter.name} scored ${stats.topBatter.runs} runs off ${stats.topBatter.balls} balls.`
      : `${stats.battingTeam} recorded ${stats.runs} total runs.`;
    const line3 = stats.topBowler
      ? `${stats.topBowler.name} took ${stats.topBowler.wickets}/${stats.topBowler.runs} in ${stats.topBowler.overs} overs.`
      : `${stats.bowlingTeam} bowled ${stats.overs} overs.`;
    return [line1, line2, line3];
  }
}
