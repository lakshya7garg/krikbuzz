import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSeededT20Script } from '../domain/t20Script.js';
import { Ball } from '../models/Ball.js';
import { InningsSummary } from '../models/InningsSummary.js';
import { Match } from '../models/Match.js';
import { MockLLMProvider } from '../services/llm/mockProvider.js';
import type { LLMProvider } from '../services/llm/provider.js';
import { MatchSimulator } from '../services/simulator.js';
import { InProcessBus, type MatchBusEvent } from '../ws/bus.js';
import { clearTestDb, startTestDb, stopTestDb } from './helpers/testDb.js';

describe('Innings summary G2 (Part 8)', () => {
  beforeAll(async () => {
    await startTestDb();
    await Promise.all([Match.init(), Ball.init(), InningsSummary.init()]);
  }, 120_000);

  afterAll(async () => {
    await stopTestDb();
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  it('generates 3 grounded highlights when innings 1 ends and rejects invented numbers', async () => {
    const bus = new InProcessBus();
    const events: MatchBusEvent[] = [];
    bus.subscribe('demo', (e) => events.push(e));

    const hallucinatingLlm: LLMProvider = {
      ...new MockLLMProvider(),
      generateInningsSummary: async () => [
        'MCH scored 999 runs in 20 overs.',
        'Invented stat 888.',
        'Another fake 777.',
      ],
    };

    const sim = new MatchSimulator({
      bus,
      matchId: 'demo',
      seed: 20261222,
      oversLimit: 2,
      llm: hallucinatingLlm,
    });
    await sim.recover();

    const script = getSeededT20Script(20261222, 2);
    const inn1Len = script.filter((d) => d.innings === 1).length;
    for (let i = 0; i < inn1Len; i++) {
      await sim.simulateTick();
    }

    await vi.waitFor(
      () => {
        expect(events.some((e) => e.type === 'innings_summary' && e.innings === 1)).toBe(true);
      },
      { timeout: 3000 },
    );

    const summaryDoc = await InningsSummary.findOne({ matchId: 'demo', cycle: 1, innings: 1 }).lean();
    expect(summaryDoc).not.toBeNull();
    expect(summaryDoc!.highlights).toHaveLength(3);
    // Hallucinated 999/888/777 were rejected in favor of factual fallback
    expect(summaryDoc!.highlights.join(' ')).not.toContain('999');
    expect(summaryDoc!.provider).toBe('template');
  });
});
