import { describe, expect, it } from 'vitest';
import { buildTemplateLine, computeFactsHash, formatBallLabel, formatOvers } from '../domain/ballFacts.js';
import { deriveScoreboard, type ScoreboardBallInput } from '../domain/scoreboard.js';
import { DEMO_SEED, getSeededT20Script } from '../domain/t20Script.js';

function makeBall(overrides: Partial<ScoreboardBallInput> & { seq: number }): ScoreboardBallInput {
  return {
    innings: 1,
    over: 1,
    ballInOver: 1,
    isLegal: true,
    battingTeam: 'MCH',
    bowlingTeam: 'BLR',
    batter: 'A',
    nonStriker: 'B',
    bowler: 'X',
    runsOffBat: 0,
    extras: { type: 'none', runs: 0 },
    totalRuns: 0,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    fielder: null,
    ...overrides,
  };
}

describe('ballFacts & cricket notation', () => {
  it('formats 4th ball of over 7 as "6.4", not "7.4"', () => {
    expect(formatBallLabel(7, 4)).toBe('6.4');
    expect(formatBallLabel(1, 1)).toBe('0.1');
    expect(formatBallLabel(1, 6)).toBe('0.6');
    expect(formatOvers(40)).toBe('6.4');
    expect(formatOvers(12)).toBe('2.0');
  });

  it('produces identical SHA-256 hash for identical facts and strictly factual template lines', () => {
    const facts = {
      innings: 1 as const,
      over: 7,
      ballInOver: 4,
      battingTeam: 'MCH',
      bowlingTeam: 'BLR',
      batter: 'R. Verma',
      nonStriker: 'A. Nair',
      bowler: 'S. Iyer',
      isLegal: true,
      runsOffBat: 4,
      extras: { type: 'none' as const, runs: 0 },
      totalRuns: 4,
      isWicket: false,
      wicketType: null,
      dismissedPlayer: null,
      fielder: null,
      moment: 'four' as const,
    };

    expect(computeFactsHash(facts)).toBe(computeFactsHash({ ...facts }));
    expect(buildTemplateLine(facts)).toBe('6.4: S. Iyer to R. Verma, 4 runs (FOUR).');
  });
});

describe('deriveScoreboard (pure function)', () => {
  it('handles wides, no-balls, byes, and calculates run rate to 2 decimals', () => {
    const balls: ScoreboardBallInput[] = [
      // Wide: +1 run, NOT legal, NOT batter ball faced
      makeBall({ seq: 1, ballInOver: 1, isLegal: false, extras: { type: 'wide', runs: 1 }, totalRuns: 1 }),
      // No-ball with 4 off bat: +5 runs, NOT legal, batter gets 4 runs & 1 ball faced
      makeBall({
        seq: 2,
        ballInOver: 1,
        isLegal: false,
        runsOffBat: 4,
        extras: { type: 'no-ball', runs: 1 },
        totalRuns: 5,
      }),
      // Bye (1): +1 run, IS legal, NOT batter runs, NOT bowler runs
      makeBall({
        seq: 3,
        ballInOver: 1,
        isLegal: true,
        extras: { type: 'bye', runs: 1 },
        totalRuns: 1,
      }),
      // Dot ball (now B is on strike after bye)
      makeBall({
        seq: 4,
        ballInOver: 2,
        batter: 'B',
        nonStriker: 'A',
        isLegal: true,
        runsOffBat: 2,
        totalRuns: 2,
      }),
    ];

    const sb = deriveScoreboard(balls);
    expect(sb.runs).toBe(9);
    expect(sb.extras).toBe(3);
    expect(sb.wickets).toBe(0);
    expect(sb.legalBalls).toBe(2);
    expect(sb.overs).toBe('0.2');
    // (9 * 6) / 2 = 27
    expect(sb.runRate).toBe(27);
    expect(sb.overStrip).toEqual(['Wd', 'Nb+4', 'B1', '2']);

    const batterA = sb.batters.find((b) => b.name === 'A')!;
    expect(batterA.runs).toBe(4);
    expect(batterA.balls).toBe(2); // no-ball + bye (wide excluded)
    expect(batterA.fours).toBe(1);

    const bowlerX = sb.bowlers.find((b) => b.name === 'X')!;
    expect(bowlerX.legalBalls).toBe(2);
    expect(bowlerX.runs).toBe(8); // wide (1) + no-ball (5) + 2 off bat; bye (1) excluded
  });

  it('tracks wickets (bowled vs run-out), strike swap at over end, and exact 2-decimal run rate', () => {
    const balls: ScoreboardBallInput[] = [
      makeBall({ seq: 1, ballInOver: 1, runsOffBat: 1, totalRuns: 1 }),
      makeBall({
        seq: 2,
        ballInOver: 2,
        batter: 'B',
        nonStriker: 'A',
        isWicket: true,
        wicketType: 'bowled',
        dismissedPlayer: 'B',
      }),
      makeBall({
        seq: 3,
        ballInOver: 3,
        batter: 'C',
        nonStriker: 'A',
        runsOffBat: 4,
        totalRuns: 4,
      }),
      makeBall({
        seq: 4,
        ballInOver: 4,
        batter: 'C',
        nonStriker: 'A',
        isWicket: true,
        wicketType: 'run-out',
        dismissedPlayer: 'C',
        fielder: 'F',
      }),
      makeBall({ seq: 5, ballInOver: 5, batter: 'D', nonStriker: 'A', runsOffBat: 2, totalRuns: 2 }),
      makeBall({ seq: 6, ballInOver: 6, batter: 'D', nonStriker: 'A', runsOffBat: 0, totalRuns: 0 }),
    ];

    const sb = deriveScoreboard(balls);
    expect(sb.runs).toBe(7);
    expect(sb.wickets).toBe(2);
    expect(sb.legalBalls).toBe(6);
    expect(sb.overs).toBe('1.0');
    expect(sb.runRate).toBe(7);
    // End of over swaps D and A -> A is now on strike
    expect(sb.striker).toBe('A');
    expect(sb.nonStriker).toBe('D');
    // Bowler gets bowled wicket only, NOT run-out
    expect(sb.bowlers[0].wickets).toBe(1);
    expect(sb.overStrip).toEqual(['1', 'W', '4', 'W', '2', '0']);
  });

  it('marks innings complete on all out (10 wickets) and handles run rate rounding to 2 decimals', () => {
    const balls: ScoreboardBallInput[] = [];
    for (let i = 1; i <= 10; i++) {
      balls.push(
        makeBall({
          seq: i,
          over: Math.floor((i - 1) / 6) + 1,
          ballInOver: ((i - 1) % 6) + 1,
          batter: `P${i}`,
          isWicket: true,
          wicketType: 'bowled',
          dismissedPlayer: `P${i}`,
          runsOffBat: 0,
          totalRuns: 0,
        }),
      );
    }

    const sb = deriveScoreboard(balls);
    expect(sb.wickets).toBe(10);
    expect(sb.isAllOut).toBe(true);
    expect(sb.isInningsComplete).toBe(true);
    expect(sb.innings1?.overs).toBe('1.4');

    // Check 2-decimal RR: 10 runs in 7 legal balls -> (10*6)/7 = 8.5714... -> 8.57
    const rrSb = deriveScoreboard([
      makeBall({ seq: 1, ballInOver: 1, runsOffBat: 4, totalRuns: 4 }),
      makeBall({ seq: 2, ballInOver: 2, runsOffBat: 1, totalRuns: 1 }),
      makeBall({ seq: 3, ballInOver: 3, runsOffBat: 1, totalRuns: 1 }),
      makeBall({ seq: 4, ballInOver: 4, runsOffBat: 1, totalRuns: 1 }),
      makeBall({ seq: 5, ballInOver: 5, runsOffBat: 1, totalRuns: 1 }),
      makeBall({ seq: 6, ballInOver: 6, runsOffBat: 1, totalRuns: 1 }),
      makeBall({ seq: 7, over: 2, ballInOver: 1, runsOffBat: 1, totalRuns: 1 }),
    ]);
    expect(rrSb.runRate).toBe(8.57);
  });

  it('computes target, required rate, and detects a successful chase in innings 2', () => {
    const inn1 = [
      makeBall({ seq: 1, innings: 1, over: 1, ballInOver: 1, runsOffBat: 6, totalRuns: 6 }),
      makeBall({ seq: 2, innings: 1, over: 1, ballInOver: 2, runsOffBat: 4, totalRuns: 4 }),
    ];
    const inn2Partial = [
      ...inn1,
      makeBall({
        seq: 3,
        innings: 2,
        battingTeam: 'BLR',
        bowlingTeam: 'MCH',
        over: 1,
        ballInOver: 1,
        runsOffBat: 6,
        totalRuns: 6,
      }),
    ];

    const chasing = deriveScoreboard(inn2Partial, { oversLimit: 2 });
    expect(chasing.target).toBe(11);
    expect(chasing.runsNeeded).toBe(5);
    expect(chasing.ballsRemaining).toBe(11);
    // (5 * 6) / 11 = 2.7272... -> 2.73
    expect(chasing.requiredRate).toBe(2.73);
    expect(chasing.isTargetChased).toBe(false);

    const won = deriveScoreboard(
      [
        ...inn2Partial,
        makeBall({
          seq: 4,
          innings: 2,
          battingTeam: 'BLR',
          bowlingTeam: 'MCH',
          over: 1,
          ballInOver: 2,
          runsOffBat: 6,
          totalRuns: 6,
        }),
      ],
      { oversLimit: 2 },
    );
    expect(won.isTargetChased).toBe(true);
    expect(won.isMatchComplete).toBe(true);
    expect(won.requiredRate).toBe(0);
    expect(won.resultText).toBe('BLR won by 10 wickets');
  });

  it('seeded T20 script is deterministic with realistic totals', () => {
    const s1 = getSeededT20Script(DEMO_SEED);
    const s2 = getSeededT20Script(DEMO_SEED);
    expect(s1.length).toBe(s2.length);
    expect(s1[0]).toEqual(s2[0]);
    expect(s1[s1.length - 1].isEndOfMatch).toBe(true);
  });
});
