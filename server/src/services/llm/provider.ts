import type { BallFactsInput } from '../../domain/ballFacts.js';

export type AskIntent =
  | 'score'
  | 'run_rate'
  | 'top_scorer'
  | 'batter_stats'
  | 'bowler_figures'
  | 'best_bowler'
  | 'extras'
  | 'last_over'
  | 'fours_and_sixes'
  | 'target'
  | 'unknown';

export interface AskClassification {
  intent: AskIntent;
  playerName?: string;
}

export interface InningsStatsForSummary {
  battingTeam: string;
  bowlingTeam: string;
  innings: 1 | 2;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  topBatter: { name: string; runs: number; balls: number } | null;
  topBowler: { name: string; wickets: number; runs: number; overs: string } | null;
}

export interface LLMProvider {
  readonly name: string;
  readonly model: string;
  generateCommentary(facts: BallFactsInput): Promise<string>;
  classifyAskIntent(question: string, playerNames: string[]): Promise<AskClassification>;
  moderateText(text: string): Promise<{ flagged: boolean; reason?: string }>;
  generateInningsSummary(stats: InningsStatsForSummary): Promise<string[]>;
}
