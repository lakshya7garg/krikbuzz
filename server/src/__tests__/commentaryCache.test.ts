import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Ball } from '../models/Ball.js';
import { CommentaryCache } from '../models/CommentaryCache.js';
import { Match } from '../models/Match.js';
import { CommentaryService, hasOnlyAllowedNumbers } from '../services/commentaryService.js';
import { MockLLMProvider } from '../services/llm/mockProvider.js';
import type { LLMProvider } from '../services/llm/provider.js';
import { MatchSimulator } from '../services/simulator.js';
import { InProcessBus, type MatchBusEvent } from '../ws/bus.js';
import { clearTestDb, startTestDb, stopTestDb } from './helpers/testDb.js';

describe('Commentary cache & non-blocking AI push (Part 4)', () => {
  beforeAll(async () => {
    await startTestDb();
    await Promise.all([Match.init(), Ball.init(), CommentaryCache.init()]);
  }, 120_000);

  afterAll(async () => {
    await stopTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  it('broadcasts ball immediately without waiting for slow LLM, caches by factsHash, and never calls LLM twice', async () => {
    const bus = new InProcessBus();
    const events: MatchBusEvent[] = [];
    bus.subscribe('demo', (e) => events.push(e));

    let llmCalls = 0;
    let releaseLlm!: () => void;
    const llmGate = new Promise<void>((resolve) => {
      releaseLlm = resolve;
    });
    const slowLlm: LLMProvider = {
      ...new MockLLMProvider(),
      name: 'slow-mock',
      model: 'test-1',
      generateCommentary: async (facts) => {
        llmCalls += 1;
        await llmGate;
        return `0.${facts.ballInOver}: ${facts.bowler} to ${facts.batter}, ${facts.totalRuns} runs.`;
      },
    };

    const commentary = new CommentaryService({ bus, llm: slowLlm, hasLlmKey: true });
    const sim = new MatchSimulator({
      bus,
      matchId: 'demo',
      seed: 20261222,
      oversLimit: 2,
      commentary,
    });
    await sim.recover();

    // Ball 1 broadcast must complete while the LLM promise is still pending!
    await sim.simulateTick();
    expect(events.some((e) => e.type === 'ball' && e.seq === 1)).toBe(true);
    expect(events.some((e) => e.type === 'commentary' && e.seq === 1)).toBe(false);

    releaseLlm();

    // Wait for background commentary push
    await vi.waitFor(
      () => {
        expect(events.some((e) => e.type === 'commentary' && e.seq === 1)).toBe(true);
      },
      { timeout: 2000 },
    );
    expect(llmCalls).toBe(1);

    const savedBall = await Ball.findOne({ matchId: 'demo', seq: 1 }).lean();
    expect(savedBall?.commentaryStatus).toBe('ai');

    // Enriching the exact same factsHash again hits CommentaryCache and does NOT call LLM again
    await commentary.enrichBallInBackground({
      matchId: 'demo',
      seq: 1,
      cycle: 2,
      factsHash: savedBall!.factsHash,
      facts: {
        innings: savedBall!.innings,
        over: savedBall!.over,
        ballInOver: savedBall!.ballInOver,
        battingTeam: savedBall!.battingTeam,
        bowlingTeam: savedBall!.bowlingTeam,
        batter: savedBall!.batter,
        nonStriker: savedBall!.nonStriker,
        bowler: savedBall!.bowler,
        isLegal: savedBall!.isLegal,
        runsOffBat: savedBall!.runsOffBat,
        extras: savedBall!.extras,
        totalRuns: savedBall!.totalRuns,
        isWicket: savedBall!.isWicket,
        wicketType: savedBall!.wicketType,
        dismissedPlayer: savedBall!.dismissedPlayer,
        fielder: savedBall!.fielder,
        moment: savedBall!.moment,
      },
    });
    expect(llmCalls).toBe(1);
    expect(events.some((e) => e.type === 'commentary' && e.cached === true)).toBe(true);
  });

  it('rejects generated commentary containing any number not present in the ball facts', async () => {
    const bus = new InProcessBus();
    const events: MatchBusEvent[] = [];
    bus.subscribe('demo', (e) => events.push(e));

    const hallucinatingLlm: LLMProvider = {
      ...new MockLLMProvider(),
      generateCommentary: async () => 'Great shot! That takes him to 999 runs at a strike rate of 185.5.',
    };

    const commentary = new CommentaryService({ bus, llm: hallucinatingLlm, hasLlmKey: true });
    const sim = new MatchSimulator({
      bus,
      matchId: 'demo',
      seed: 20261222,
      oversLimit: 2,
      commentary,
    });
    await sim.recover();
    await sim.simulateTick();

    await vi.waitFor(async () => {
      const b = await Ball.findOne({ matchId: 'demo', seq: 1 }).lean();
      expect(b?.commentaryStatus).toBe('failed');
    });

    // No bogus commentary pushed; templateLine remains intact
    expect(events.some((e) => e.type === 'commentary')).toBe(false);
    const ball = await Ball.findOne({ matchId: 'demo', seq: 1 }).lean();
    expect(ball?.commentary).toBe(ball?.templateLine);

    expect(
      hasOnlyAllowedNumbers('6.4: S. Iyer to R. Verma, 4 runs.', {
        innings: 1,
        over: 7,
        ballInOver: 4,
        battingTeam: 'MCH',
        bowlingTeam: 'BLR',
        batter: 'R. Verma',
        nonStriker: 'A. Nair',
        bowler: 'S. Iyer',
        isLegal: true,
        runsOffBat: 4,
        extras: { type: 'none', runs: 0 },
        totalRuns: 4,
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        fielder: null,
        moment: 'four',
      }),
    ).toBe(true);
  });
});
