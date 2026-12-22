import type { BallExtras, BallMoment, WicketType } from '../models/Ball.js';
import type { TeamInfo } from '../models/Match.js';
import { determineMoment, formatBallLabel } from './ballFacts.js';

export const DEMO_MATCH_ID = 'demo';
export const DEMO_SEED = 20261222;
export const DEMO_OVERS_LIMIT = 20;

export const DEMO_TEAM_A: TeamInfo = {
  name: 'Mumbai Challengers',
  shortName: 'MCH',
  players: [
    'R. Verma',
    'A. Nair',
    'K. Deshmukh',
    'V. Kulkarni',
    'D. Joshi',
    'S. Patil',
    'M. Rathore',
    'P. Shinde',
    'H. Tiwari',
    'T. Gokhale',
    'N. Sawant',
  ],
};

export const DEMO_TEAM_B: TeamInfo = {
  name: 'Bengaluru Royals',
  shortName: 'BLR',
  players: [
    'A. Gowda',
    'P. Menon',
    'R. Hegde',
    'K. Reddy',
    'S. Iyer',
    'D. Rao',
    'N. Bhat',
    'V. Shetty',
    'J. Kumar',
    'M. Das',
    'G. Prasad',
  ],
};

export interface ScriptedDelivery {
  scriptIndex: number;
  innings: 1 | 2;
  over: number; // 1-based (1..20)
  ballInOver: number; // 1..6
  label: string; // cricket notation, e.g. "6.4"
  isLegal: boolean;
  battingTeam: string;
  bowlingTeam: string;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsOffBat: number;
  extras: BallExtras;
  totalRuns: number;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  fielder: string | null;
  moment: BallMoment;
  isFirstBallOfOver: boolean;
  isEndOfOver: boolean;
  isEndOfInnings: boolean;
  isEndOfMatch: boolean;
}

/** Deterministic 32-bit PRNG (Mulberry32). */
function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WICKET_TYPES: WicketType[] = ['caught', 'bowled', 'lbw', 'run-out', 'stumped'];

function generateInningsDeliveries(
  rand: () => number,
  innings: 1 | 2,
  battingTeam: TeamInfo,
  bowlingTeam: TeamInfo,
  oversLimit: number,
  target: number | null,
  startIndex: number,
  aggressionBoost: number,
): { deliveries: ScriptedDelivery[]; runs: number; wickets: number; legalBalls: number } {
  const deliveries: ScriptedDelivery[] = [];
  const bowlers = bowlingTeam.players.slice(6, 11); // 5 bowlers, max 4 overs each

  let striker = battingTeam.players[0];
  let nonStriker = battingTeam.players[1];
  let nextBatterIdx = 2;

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let scriptIndex = startIndex;

  for (let over = 1; over <= oversLimit; over++) {
    const bowler = bowlers[(over - 1) % bowlers.length];
    let legalInOver = 0;
    let firstBallOfOver = true;

    while (legalInOver < 6) {
      const ballInOver = legalInOver + 1;
      const roll = rand();

      let isLegal = true;
      let runsOffBat = 0;
      let extras: BallExtras = { type: 'none', runs: 0 };
      let isWicket = false;
      let wicketType: WicketType | null = null;
      let dismissedPlayer: string | null = null;
      let fielder: string | null = null;

      // Death-over and chase aggression tweak
      const isPowerplay = over <= 6;
      const isDeath = over >= 16;
      const boost = aggressionBoost + (isDeath ? 0.04 : isPowerplay ? 0.015 : 0);

      if (roll < 0.032) {
        // Wide (illegal, extra run, optional second run)
        isLegal = false;
        const wideRuns = rand() < 0.12 ? 2 : 1;
        extras = { type: 'wide', runs: wideRuns };
      } else if (roll < 0.043) {
        // No-ball (illegal, 1 extra + optional bat runs)
        isLegal = false;
        const batRoll = rand();
        if (batRoll < 0.45) runsOffBat = 0;
        else if (batRoll < 0.75) runsOffBat = 1;
        else if (batRoll < 0.9) runsOffBat = 4;
        else runsOffBat = 6;
        extras = { type: 'no-ball', runs: 1 };
      } else if (roll < 0.056) {
        // Bye or leg-bye (legal)
        extras = { type: rand() < 0.5 ? 'bye' : 'leg-bye', runs: rand() < 0.8 ? 1 : 2 };
      } else {
        // Normal legal delivery
        const pWicket = 0.042 + (isDeath ? 0.012 : 0);
        const pSix = 0.055 + boost * 0.5;
        const pFour = 0.115 + boost * 0.5;
        const pThree = 0.01;
        const pTwo = 0.085;
        const pOne = 0.36;

        const r = rand();
        if (r < pWicket) {
          isWicket = true;
          wicketType = WICKET_TYPES[Math.floor(rand() * WICKET_TYPES.length)];
          dismissedPlayer = striker;
          if (wicketType === 'caught' || wicketType === 'run-out') {
            fielder = bowlingTeam.players[Math.floor(rand() * bowlingTeam.players.length)];
          }
        } else if (r < pWicket + pSix) {
          runsOffBat = 6;
        } else if (r < pWicket + pSix + pFour) {
          runsOffBat = 4;
        } else if (r < pWicket + pSix + pFour + pThree) {
          runsOffBat = 3;
        } else if (r < pWicket + pSix + pFour + pThree + pTwo) {
          runsOffBat = 2;
        } else if (r < pWicket + pSix + pFour + pThree + pTwo + pOne) {
          runsOffBat = 1;
        } else {
          runsOffBat = 0;
        }
      }

      const totalRuns = runsOffBat + extras.runs;
      runs += totalRuns;
      if (isLegal) {
        legalInOver += 1;
        legalBalls += 1;
      }
      if (isWicket) {
        wickets += 1;
      }

      const isAllOut = wickets >= 10;
      const isTargetChased = target !== null && runs >= target;
      const isEndOfOver = legalInOver === 6 || isAllOut || isTargetChased;
      const isEndOfInnings =
        isAllOut || isTargetChased || (over === oversLimit && legalInOver === 6);

      deliveries.push({
        scriptIndex,
        innings,
        over,
        ballInOver,
        label: formatBallLabel(over, ballInOver),
        isLegal,
        battingTeam: battingTeam.shortName,
        bowlingTeam: bowlingTeam.shortName,
        batter: striker,
        nonStriker,
        bowler,
        runsOffBat,
        extras,
        totalRuns,
        isWicket,
        wicketType,
        dismissedPlayer,
        fielder,
        moment: determineMoment(runsOffBat, isWicket),
        isFirstBallOfOver: firstBallOfOver,
        isEndOfOver,
        isEndOfInnings,
        isEndOfMatch: innings === 2 && isEndOfInnings,
      });

      firstBallOfOver = false;
      scriptIndex += 1;

      if (isEndOfInnings) {
        return { deliveries, runs, wickets, legalBalls };
      }

      // Next batter replaces dismissed striker
      if (isWicket && nextBatterIdx < battingTeam.players.length) {
        striker = battingTeam.players[nextBatterIdx];
        nextBatterIdx += 1;
      } else {
        const swapRuns =
          extras.type === 'wide'
            ? Math.max(0, extras.runs - 1)
            : extras.type === 'bye' || extras.type === 'leg-bye'
              ? extras.runs
              : runsOffBat;
        if (swapRuns % 2 === 1) {
          [striker, nonStriker] = [nonStriker, striker];
        }
      }

      // End-of-over strike swap
      if (legalInOver === 6) {
        [striker, nonStriker] = [nonStriker, striker];
      }
    }
  }

  return { deliveries, runs, wickets, legalBalls };
}

const scriptCache = new Map<string, ScriptedDelivery[]>();

/**
 * Generates the exact same deterministic 2-innings T20 script for a given seed.
 * Cached in memory per (seed, oversLimit).
 */
export function getSeededT20Script(
  seed: number = DEMO_SEED,
  oversLimit: number = DEMO_OVERS_LIMIT,
  teamA: TeamInfo = DEMO_TEAM_A,
  teamB: TeamInfo = DEMO_TEAM_B,
): ScriptedDelivery[] {
  const key = `${seed}:${oversLimit}:${teamA.shortName}:${teamB.shortName}`;
  const cached = scriptCache.get(key);
  if (cached) return cached;

  const rand = createPrng(seed);
  const inn1 = generateInningsDeliveries(rand, 1, teamA, teamB, oversLimit, null, 0, 0);
  const target = inn1.runs + 1;
  // Slightly higher chasing intent so chases finish close or slightly early
  const inn2 = generateInningsDeliveries(
    rand,
    2,
    teamB,
    teamA,
    oversLimit,
    target,
    inn1.deliveries.length,
    0.03,
  );

  const script = [...inn1.deliveries, ...inn2.deliveries];
  scriptCache.set(key, script);
  return script;
}
