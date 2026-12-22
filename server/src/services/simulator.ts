import { buildTemplateLine, computeFactsHash, type BallFactsInput } from '../domain/ballFacts.js';
import { deriveScoreboard, type Scoreboard } from '../domain/scoreboard.js';
import {
  DEMO_MATCH_ID,
  DEMO_OVERS_LIMIT,
  DEMO_SEED,
  DEMO_TEAM_A,
  DEMO_TEAM_B,
  getSeededT20Script,
} from '../domain/t20Script.js';
import { HttpError } from '../middleware/errorHandler.js';
import { Ball, type IBall } from '../models/Ball.js';
import { Match, type MatchDocument, type TeamInfo } from '../models/Match.js';
import type { BallBroadcastEvent, MatchBus } from '../ws/bus.js';
import type { CommentaryService } from './commentaryService.js';
import { generateAndPublishInningsSummary } from './inningsSummaryService.js';
import type { LLMProvider } from './llm/provider.js';
import {
  getLeaderboard,
  lockOverPredictions,
  settleOverPredictions,
} from './predictionService.js';

export interface SimulatorOptions {
  bus: MatchBus;
  matchId?: string;
  intervalMs?: number;
  seed?: number;
  oversLimit?: number;
  teamA?: TeamInfo;
  teamB?: TeamInfo;
  title?: string;
  commentary?: CommentaryService;
  llm?: LLMProvider;
}

export interface SimulateTickResult {
  ball: BallBroadcastEvent;
  scoreboard: Scoreboard;
}

export class MatchSimulator {
  readonly matchId: string;
  private readonly intervalMs: number;
  private readonly bus: MatchBus;
  private readonly seed: number;
  private readonly oversLimit: number;
  private readonly teamA: TeamInfo;
  private readonly teamB: TeamInfo;
  private readonly title: string;
  private readonly commentary?: CommentaryService;
  private readonly llm?: LLMProvider;

  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private tickInFlight = false;
  private lastPublishedSeq = 0;
  private nextTickAt = 0;

  constructor(options: SimulatorOptions) {
    this.bus = options.bus;
    this.matchId = options.matchId ?? DEMO_MATCH_ID;
    this.intervalMs = options.intervalMs ?? 2500;
    this.seed = options.seed ?? DEMO_SEED;
    this.oversLimit = options.oversLimit ?? DEMO_OVERS_LIMIT;
    this.teamA = options.teamA ?? DEMO_TEAM_A;
    this.teamB = options.teamB ?? DEMO_TEAM_B;
    this.title = options.title ?? `${this.teamA.name} vs ${this.teamB.name}`;
    this.commentary = options.commentary;
    this.llm = options.llm;
  }

  /**
   * Last seq actually saved and published — NEVER read from pre-save match.lastSeq.
   */
  getLastPublishedSeq(): number {
    return this.lastPublishedSeq;
  }

  async ensureMatchExists(): Promise<MatchDocument> {
    const existing = await Match.findOne({ matchId: this.matchId });
    if (existing) {
      return existing;
    }

    try {
      return await Match.create({
        matchId: this.matchId,
        title: this.title,
        teamA: this.teamA,
        teamB: this.teamB,
        oversLimit: this.oversLimit,
        status: 'live',
        currentCycle: 1,
        lastSeq: 0,
        currentInnings: 1,
        scriptCursor: 0,
        closedInnings: 1,
        closedThroughOver: 0,
        ballIntervalMs: this.intervalMs,
        seed: this.seed,
      });
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      if (code === 11000) {
        const refetched = await Match.findOne({ matchId: this.matchId });
        if (refetched) return refetched;
      }
      throw err;
    }
  }

  /**
   * Restart recovery per PLAN.md §6.4:
   * - Reconciles lastSeq = max(match.lastSeq, maxBall.seq) so TTL pruning never resets seq.
   * - Restores cycle, innings, closedThroughOver, and scriptCursor from the last saved ball.
   */
  async recover(): Promise<MatchDocument> {
    const match = await this.ensureMatchExists();
    const lastBall = await Ball.findOne({ matchId: this.matchId }).sort({ seq: -1 }).lean();

    const reconciledLastSeq = Math.max(match.lastSeq, lastBall?.seq ?? 0);
    // Use the last saved/published ball's seq as watermark (fall back to match.lastSeq only if all balls expired).
    this.lastPublishedSeq = lastBall?.seq ?? match.lastSeq;

    let currentCycle = match.currentCycle;
    let currentInnings: 1 | 2 = match.currentInnings;
    let scriptCursor = match.scriptCursor;
    let closedInnings: 1 | 2 = match.closedInnings;
    let closedThroughOver = match.closedThroughOver;

    if (lastBall) {
      currentCycle = lastBall.cycle;
      currentInnings = lastBall.innings;
      scriptCursor = lastBall.scriptIndex + 1;
      closedInnings = lastBall.innings;
      closedThroughOver = lastBall.over;
    }

    match.lastSeq = reconciledLastSeq;
    match.currentCycle = currentCycle;
    match.currentInnings = currentInnings;
    match.scriptCursor = scriptCursor;
    match.closedInnings = closedInnings;
    match.closedThroughOver = closedThroughOver;
    match.updatedAt = new Date();
    await match.save();

    console.log(
      `[sim] Recovered matchId=${this.matchId} cycle=${currentCycle} innings=${currentInnings} lastSeq=${reconciledLastSeq} cursor=${scriptCursor}`,
    );

    return match;
  }

  async start(): Promise<void> {
    if (this.running) return;
    await this.recover();
    this.running = true;
    this.nextTickAt = Date.now() + this.intervalMs;
    this.scheduleNext();
    console.log(`[sim] Started matchId=${this.matchId} interval=${this.intervalMs}ms`);
  }

  stop(): void {
    this.running = false;
    this.nextTickAt = 0;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    console.log(`[sim] Stopped matchId=${this.matchId}`);
  }

  private scheduleNext(): void {
    if (!this.running) return;
    // Schedule relative to planned start time so slow writes do not drift the average cadence.
    const delay = Math.max(0, this.nextTickAt - Date.now());
    this.timer = setTimeout(async () => {
      if (!this.running) return;
      try {
        await this.simulateTick();
      } catch (err) {
        if (err instanceof HttpError && err.code === 'TICK_IN_FLIGHT') {
          // Admin simulate ran at the exact same moment; keep planned schedule.
        } else {
          console.error(`[sim] Tick failed for matchId=${this.matchId}:`, err);
        }
      } finally {
        if (this.running) {
          this.nextTickAt += this.intervalMs;
          const now = Date.now();
          if (this.nextTickAt < now - this.intervalMs) {
            this.nextTickAt = now;
          }
          this.scheduleNext();
        }
      }
    }, delay);
    this.timer.unref?.();
  }

  /**
   * Synchronously closes an over in server state BEFORE its first ball
   * is saved or broadcast, locks pending Prediction docs, and emits prediction_locked.
   */
  private async closeOverBeforeBall(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number,
  ): Promise<void> {
    const lockedAt = new Date();
    await Match.updateOne(
      { matchId },
      {
        $set: {
          closedInnings: innings,
          closedThroughOver: over,
          updatedAt: lockedAt,
        },
      },
    );
    await lockOverPredictions(matchId, cycle, innings, over, lockedAt);
    this.bus.publish(matchId, {
      type: 'prediction_locked',
      matchId,
      cycle,
      innings,
      over,
      lockedAt: lockedAt.toISOString(),
    });
  }

  /**
   * Advances exactly one delivery through the single-flight mutex.
   * Shared by the background loop and admin POST /api/matches/:id/simulate.
   * Never waits for any LLM call.
   */
  async simulateTick(): Promise<SimulateTickResult> {
    if (this.tickInFlight) {
      throw new HttpError(
        409,
        'TICK_IN_FLIGHT',
        'A simulation tick is already in progress. Please retry.',
      );
    }

    this.tickInFlight = true;
    try {
      const match = await Match.findOne({ matchId: this.matchId });
      if (!match) {
        throw new HttpError(404, 'MATCH_NOT_FOUND', `Match '${this.matchId}' not found.`);
      }

      const script = getSeededT20Script(match.seed, match.oversLimit, match.teamA, match.teamB);
      let nextCycle = match.currentCycle;
      let nextCursor = match.scriptCursor;
      let startedNewCycle = false;

      if (nextCursor >= script.length) {
        // Loop immediately with NO pause into a new cycle; seq keeps increasing forever.
        nextCycle += 1;
        nextCursor = 0;
        startedNewCycle = true;
      }

      const delivery = script[nextCursor];

      // TODO(Phase 6): lock pending predictions and emit prediction_locked here.
      if (delivery.isFirstBallOfOver) {
        await this.closeOverBeforeBall(match.matchId, nextCycle, delivery.innings, delivery.over);
      }

      // Atomically allocate strictly increasing seq (never resets across cycles).
      const seqDoc = await Match.findOneAndUpdate(
        { matchId: match.matchId },
        { $inc: { lastSeq: 1 } },
        { returnDocument: 'after' },
      );
      if (!seqDoc) {
        throw new HttpError(404, 'MATCH_NOT_FOUND', `Match '${this.matchId}' not found.`);
      }
      const seq = seqDoc.lastSeq;

      const facts: BallFactsInput = {
        innings: delivery.innings,
        over: delivery.over,
        ballInOver: delivery.ballInOver,
        battingTeam: delivery.battingTeam,
        bowlingTeam: delivery.bowlingTeam,
        batter: delivery.batter,
        nonStriker: delivery.nonStriker,
        bowler: delivery.bowler,
        isLegal: delivery.isLegal,
        runsOffBat: delivery.runsOffBat,
        extras: delivery.extras,
        totalRuns: delivery.totalRuns,
        isWicket: delivery.isWicket,
        wicketType: delivery.wicketType,
        dismissedPlayer: delivery.dismissedPlayer,
        fielder: delivery.fielder,
        moment: delivery.moment,
      };

      const factsHash = computeFactsHash(facts);
      const templateLine = buildTemplateLine(facts);
      const createdAt = new Date();

      const ballDoc: IBall = {
        matchId: match.matchId,
        seq,
        cycle: nextCycle,
        innings: delivery.innings,
        over: delivery.over,
        ballInOver: delivery.ballInOver,
        label: delivery.label,
        scriptIndex: delivery.scriptIndex,
        isLegal: delivery.isLegal,
        battingTeam: delivery.battingTeam,
        bowlingTeam: delivery.bowlingTeam,
        batter: delivery.batter,
        nonStriker: delivery.nonStriker,
        bowler: delivery.bowler,
        runsOffBat: delivery.runsOffBat,
        extras: delivery.extras,
        totalRuns: delivery.totalRuns,
        isWicket: delivery.isWicket,
        wicketType: delivery.wicketType,
        dismissedPlayer: delivery.dismissedPlayer,
        fielder: delivery.fielder,
        moment: delivery.moment,
        factsHash,
        templateLine,
        commentary: templateLine,
        commentaryStatus: 'template',
        createdAt,
      };

      await Ball.create(ballDoc);

      await Match.updateOne(
        { matchId: match.matchId },
        {
          $set: {
            currentCycle: nextCycle,
            currentInnings: delivery.innings,
            scriptCursor: delivery.scriptIndex + 1,
            updatedAt: createdAt,
          },
        },
      );

      // Compute current-cycle scoreboard from stored balls via the single pure function.
      const cycleBalls = await Ball.find({ matchId: match.matchId, cycle: nextCycle })
        .sort({ seq: 1 })
        .lean();

      const scoreboard = deriveScoreboard(cycleBalls, {
        oversLimit: match.oversLimit,
        defaultBattingTeam: match.teamA.shortName,
        defaultBowlingTeam: match.teamB.shortName,
      });

      const ballEvent: BallBroadcastEvent = {
        type: 'ball',
        matchId: match.matchId,
        seq: ballDoc.seq,
        cycle: ballDoc.cycle,
        innings: ballDoc.innings,
        over: ballDoc.over,
        ballInOver: ballDoc.ballInOver,
        label: ballDoc.label,
        isLegal: ballDoc.isLegal,
        battingTeam: ballDoc.battingTeam,
        bowlingTeam: ballDoc.bowlingTeam,
        batter: ballDoc.batter,
        nonStriker: ballDoc.nonStriker,
        bowler: ballDoc.bowler,
        runsOffBat: ballDoc.runsOffBat,
        extras: ballDoc.extras,
        totalRuns: ballDoc.totalRuns,
        isWicket: ballDoc.isWicket,
        wicketType: ballDoc.wicketType,
        dismissedPlayer: ballDoc.dismissedPlayer,
        fielder: ballDoc.fielder,
        moment: ballDoc.moment,
        templateLine: ballDoc.templateLine,
        commentary: ballDoc.commentary,
        commentaryStatus: ballDoc.commentaryStatus,
        isReplay: false,
        scoreboard,
        createdAt: createdAt.toISOString(),
      };

      // Update published watermark ONLY after Ball is saved, right before publishing.
      this.lastPublishedSeq = ballDoc.seq;

      if (startedNewCycle) {
        this.bus.publish(match.matchId, {
          type: 'cycle_started',
          matchId: match.matchId,
          cycle: nextCycle,
          firstSeq: ballDoc.seq,
        });
      }

      this.bus.publish(match.matchId, ballEvent);

      // Fire-and-forget AI commentary enrichment (never blocks ball broadcast)
      if (this.commentary) {
        void this.commentary.enrichBallInBackground({
          matchId: match.matchId,
          seq: ballDoc.seq,
          cycle: nextCycle,
          factsHash,
          facts,
        });
      }

      if (delivery.isEndOfOver) {
        const settled = await settleOverPredictions(
          match.matchId,
          nextCycle,
          delivery.innings,
          delivery.over,
          delivery.isEndOfInnings,
        );
        const leaderboard = await getLeaderboard(match.matchId);
        this.bus.publish(match.matchId, {
          type: 'leaderboard',
          matchId: match.matchId,
          scope: 'all_cycles',
          settledOver: {
            cycle: nextCycle,
            innings: delivery.innings,
            over: delivery.over,
            actualRuns: settled.actualRuns,
            actualBucket: settled.actualBucket,
          },
          leaderboard,
        });
      }

      if (delivery.isEndOfInnings && this.llm) {
        void generateAndPublishInningsSummary({
          matchId: match.matchId,
          cycle: nextCycle,
          innings: delivery.innings,
          oversLimit: match.oversLimit,
          llm: this.llm,
          bus: this.bus,
        });
      }

      return { ball: ballEvent, scoreboard };
    } finally {
      this.tickInFlight = false;
    }
  }
}
