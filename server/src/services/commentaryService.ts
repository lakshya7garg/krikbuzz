import {
  buildTemplateLine,
  computeFactsHash,
  formatBallLabel,
  type BallFactsInput,
} from '../domain/ballFacts.js';
import { getSeededT20Script } from '../domain/t20Script.js';
import { Ball } from '../models/Ball.js';
import { CommentaryCache } from '../models/CommentaryCache.js';
import type { MatchBus } from '../ws/bus.js';
import type { LLMProvider } from './llm/provider.js';

/**
 * Verifies every numeric token in generated commentary exists in the ball's facts.
 * Prevents the LLM from inventing scores, strike rates, overs, or stats.
 */
export function hasOnlyAllowedNumbers(text: string, facts: BallFactsInput): boolean {
  const label = formatBallLabel(facts.over, facts.ballInOver);
  const allowed = new Set<string>([
    label,
    String(Math.max(0, facts.over - 1)),
    String(facts.over),
    String(facts.ballInOver),
    String(facts.innings),
    String(facts.runsOffBat),
    String(facts.extras.runs),
    String(facts.totalRuns),
  ]);

  const found = text.match(/\d+(?:\.\d+)?/g) ?? [];
  for (const num of found) {
    if (!allowed.has(num)) {
      return false;
    }
  }
  return true;
}

export interface CommentaryServiceOptions {
  llm: LLMProvider;
  bus: MatchBus;
  hasLlmKey: boolean;
}

export class CommentaryService {
  private readonly llm: LLMProvider;
  private readonly bus: MatchBus;
  private readonly hasLlmKey: boolean;
  private warming = false;
  private stopped = false;

  constructor(options: CommentaryServiceOptions) {
    this.llm = options.llm;
    this.bus = options.bus;
    this.hasLlmKey = options.hasLlmKey;
  }

  stop(): void {
    this.stopped = true;
  }

  /**
   * Non-blocking background enrichment for a single already-broadcast ball.
   */
  async enrichBallInBackground(params: {
    matchId: string;
    seq: number;
    cycle: number;
    factsHash: string;
    facts: BallFactsInput;
  }): Promise<void> {
    try {
      const existing = await CommentaryCache.findOneAndUpdate(
        { factsHash: params.factsHash },
        { $set: { lastUsedAt: new Date() } },
        { returnDocument: 'after' },
      ).lean();

      if (existing) {
        await Ball.updateOne(
          { matchId: params.matchId, seq: params.seq },
          { $set: { commentary: existing.text, commentaryStatus: 'ai' } },
        );
        this.bus.publish(params.matchId, {
          type: 'commentary',
          matchId: params.matchId,
          seq: params.seq,
          cycle: params.cycle,
          text: existing.text,
          cached: true,
        });
        return;
      }

      const generated = (await this.llm.generateCommentary(params.facts)).trim();
      const valid =
        generated.length > 0 &&
        generated.length <= 220 &&
        hasOnlyAllowedNumbers(generated, params.facts);

      if (!valid) {
        await Ball.updateOne(
          { matchId: params.matchId, seq: params.seq },
          { $set: { commentaryStatus: 'failed' } },
        );
        return;
      }

      try {
        await CommentaryCache.create({
          factsHash: params.factsHash,
          text: generated,
          provider: this.llm.name,
          model: this.llm.model,
        });
      } catch (err) {
        if ((err as { code?: unknown })?.code !== 11000) throw err;
      }

      await Ball.updateOne(
        { matchId: params.matchId, seq: params.seq },
        { $set: { commentary: generated, commentaryStatus: 'ai' } },
      );

      this.bus.publish(params.matchId, {
        type: 'commentary',
        matchId: params.matchId,
        seq: params.seq,
        cycle: params.cycle,
        text: generated,
        cached: false,
      });
    } catch (err) {
      console.error(`[ai] Background commentary error seq=${params.seq}:`, err);
    }
  }

  /**
   * Ahead-of-time rate-limited batch pre-warming for the deterministic demo script.
   */
  async warmDemoScriptCache(batchSize = 5, delayBetweenBatchesMs = 1500): Promise<number> {
    if (!this.hasLlmKey || this.warming || this.stopped) return 0;
    this.warming = true;
    let warmed = 0;

    try {
      const script = getSeededT20Script();
      const uncached: Array<{ factsHash: string; facts: BallFactsInput }> = [];

      const hashes = script.map((d) => {
        const facts: BallFactsInput = {
          innings: d.innings,
          over: d.over,
          ballInOver: d.ballInOver,
          battingTeam: d.battingTeam,
          bowlingTeam: d.bowlingTeam,
          batter: d.batter,
          nonStriker: d.nonStriker,
          bowler: d.bowler,
          isLegal: d.isLegal,
          runsOffBat: d.runsOffBat,
          extras: d.extras,
          totalRuns: d.totalRuns,
          isWicket: d.isWicket,
          wicketType: d.wicketType,
          dismissedPlayer: d.dismissedPlayer,
          fielder: d.fielder,
          moment: d.moment,
        };
        return { factsHash: computeFactsHash(facts), facts };
      });

      const existing = await CommentaryCache.find({
        factsHash: { $in: hashes.map((h) => h.factsHash) },
      })
        .select({ factsHash: 1 })
        .lean();
      const existingSet = new Set(existing.map((e) => e.factsHash));

      for (const item of hashes) {
        if (!existingSet.has(item.factsHash)) {
          existingSet.add(item.factsHash);
          uncached.push(item);
        }
      }

      for (let i = 0; i < uncached.length; i += batchSize) {
        if (this.stopped) break;
        const slice = uncached.slice(i, i + batchSize);
        await Promise.all(
          slice.map(async ({ factsHash, facts }) => {
            try {
              const generated = (await this.llm.generateCommentary(facts)).trim();
              const text =
                generated && generated.length <= 220 && hasOnlyAllowedNumbers(generated, facts)
                  ? generated
                  : buildTemplateLine(facts);
              await CommentaryCache.updateOne(
                { factsHash },
                {
                  $setOnInsert: {
                    factsHash,
                    text,
                    provider: this.llm.name,
                    model: this.llm.model,
                    createdAt: new Date(),
                    lastUsedAt: new Date(),
                  },
                },
                { upsert: true },
              );
              warmed += 1;
            } catch {
              // Skip failed item; live tick will handle or use template
            }
          }),
        );
        if (i + batchSize < uncached.length && !this.stopped) {
          await new Promise((r) => setTimeout(r, delayBetweenBatchesMs));
        }
      }
    } finally {
      this.warming = false;
    }

    return warmed;
  }
}
