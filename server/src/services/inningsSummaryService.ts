import { deriveScoreboard } from '../domain/scoreboard.js';
import { Ball } from '../models/Ball.js';
import { InningsSummary } from '../models/InningsSummary.js';
import type { MatchBus } from '../ws/bus.js';
import type { InningsStatsForSummary, LLMProvider } from './llm/provider.js';

function hasOnlyAllowedSummaryNumbers(highlights: string[], stats: InningsStatsForSummary): boolean {
  const allowed = new Set<string>([
    String(stats.innings),
    String(stats.runs),
    String(stats.wickets),
    stats.overs,
    String(stats.runRate),
    stats.runRate.toFixed(2),
    stats.runRate.toFixed(1),
  ]);
  if (stats.topBatter) {
    allowed.add(String(stats.topBatter.runs));
    allowed.add(String(stats.topBatter.balls));
  }
  if (stats.topBowler) {
    allowed.add(String(stats.topBowler.wickets));
    allowed.add(String(stats.topBowler.runs));
    allowed.add(stats.topBowler.overs);
  }

  for (const line of highlights) {
    const nums = line.match(/\d+(?:\.\d+)?/g) ?? [];
    for (const num of nums) {
      if (!allowed.has(num)) return false;
    }
  }
  return true;
}

function buildFallbackHighlights(stats: InningsStatsForSummary): string[] {
  const line1 = `${stats.battingTeam} finished innings ${stats.innings} at ${stats.runs}/${stats.wickets} in ${stats.overs} overs (RR ${stats.runRate.toFixed(2)}).`;
  const line2 = stats.topBatter
    ? `${stats.topBatter.name} scored ${stats.topBatter.runs} runs off ${stats.topBatter.balls} balls.`
    : `${stats.battingTeam} totaled ${stats.runs} runs.`;
  const line3 = stats.topBowler
    ? `${stats.topBowler.name} took ${stats.topBowler.wickets}/${stats.topBowler.runs} in ${stats.topBowler.overs} overs.`
    : `${stats.bowlingTeam} bowled ${stats.overs} overs.`;
  return [line1, line2, line3];
}

export async function generateAndPublishInningsSummary(params: {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  oversLimit: number;
  llm: LLMProvider;
  bus: MatchBus;
}): Promise<void> {
  const existing = await InningsSummary.findOne({
    matchId: params.matchId,
    cycle: params.cycle,
    innings: params.innings,
  }).lean();
  if (existing) return;

  const balls = await Ball.find({
    matchId: params.matchId,
    cycle: params.cycle,
    innings: params.innings,
  })
    .sort({ seq: 1 })
    .lean();
  if (balls.length === 0) return;

  const sb = deriveScoreboard(balls, { oversLimit: params.oversLimit });
  const topBatter = [...sb.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] ?? null;
  const topBowler = [...sb.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] ?? null;

  const stats: InningsStatsForSummary = {
    battingTeam: sb.battingTeam,
    bowlingTeam: sb.bowlingTeam,
    innings: params.innings,
    runs: sb.runs,
    wickets: sb.wickets,
    overs: sb.overs,
    runRate: sb.runRate,
    topBatter: topBatter ? { name: topBatter.name, runs: topBatter.runs, balls: topBatter.balls } : null,
    topBowler: topBowler
      ? { name: topBowler.name, wickets: topBowler.wickets, runs: topBowler.runs, overs: topBowler.overs }
      : null,
  };

  let highlights = buildFallbackHighlights(stats);
  let providerName = 'template';
  try {
    const candidate = await params.llm.generateInningsSummary(stats);
    if (
      Array.isArray(candidate) &&
      candidate.length === 3 &&
      candidate.every((h) => typeof h === 'string' && h.trim().length > 0) &&
      hasOnlyAllowedSummaryNumbers(candidate, stats)
    ) {
      highlights = candidate.map((h) => h.trim());
      providerName = params.llm.name;
    }
  } catch {
    // Keep factual fallback highlights
  }

  try {
    await InningsSummary.create({
      matchId: params.matchId,
      cycle: params.cycle,
      innings: params.innings,
      highlights,
      snapshot: {
        runs: stats.runs,
        wickets: stats.wickets,
        overs: stats.overs,
        runRate: stats.runRate,
        topBatter: stats.topBatter?.name ?? null,
        topBowler: stats.topBowler?.name ?? null,
      },
      provider: providerName,
    });
  } catch (err) {
    if ((err as { code?: unknown })?.code === 11000) return;
    throw err;
  }

  params.bus.publish(params.matchId, {
    type: 'innings_summary',
    matchId: params.matchId,
    cycle: params.cycle,
    innings: params.innings,
    highlights,
    snapshot: {
      runs: stats.runs,
      wickets: stats.wickets,
      overs: stats.overs,
      runRate: stats.runRate,
    },
  });
}
