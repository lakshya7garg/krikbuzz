import type { BallExtras, WicketType } from '../models/Ball.js';
import { formatOvers, formatOverStripToken, round2 } from './ballFacts.js';

export interface ScoreboardBallInput {
  seq: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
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
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
}

export interface InningsSnapshot {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
}

export interface Scoreboard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  target: number | null;
  requiredRate: number | null;
  runsNeeded: number | null;
  ballsRemaining: number | null;
  isAllOut: boolean;
  isTargetChased: boolean;
  isInningsComplete: boolean;
  isMatchComplete: boolean;
  resultText: string | null;
  striker: string | null;
  nonStriker: string | null;
  currentBowler: string | null;
  overStrip: string[];
  currentOverNumber: number;
  batters: BatterStats[];
  bowlers: BowlerStats[];
  innings1: InningsSnapshot | null;
}

export interface DeriveScoreboardOptions {
  oversLimit?: number;
  defaultBattingTeam?: string;
  defaultBowlingTeam?: string;
}

function summarizeInnings(
  balls: ScoreboardBallInput[],
  innings: 1 | 2,
  oversLimit: number,
  target: number | null,
): {
  snapshot: InningsSnapshot;
  batters: BatterStats[];
  bowlers: BowlerStats[];
  overStrip: string[];
  currentOverNumber: number;
  striker: string | null;
  nonStriker: string | null;
  currentBowler: string | null;
  isAllOut: boolean;
  isTargetChased: boolean;
  isInningsComplete: boolean;
} {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;

  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();

  const ensureBatter = (name: string): BatterStats => {
    let entry = batterMap.get(name);
    if (!entry) {
      entry = { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, out: false, dismissal: null };
      batterMap.set(name, entry);
    }
    return entry;
  };

  const ensureBowler = (name: string): BowlerStats => {
    let entry = bowlerMap.get(name);
    if (!entry) {
      entry = { name, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0, economy: 0 };
      bowlerMap.set(name, entry);
    }
    return entry;
  };

  for (const ball of balls) {
    runs += ball.totalRuns;
    extras += ball.extras.runs;
    if (ball.isLegal) {
      legalBalls += 1;
    }

    const batter = ensureBatter(ball.batter);
    ensureBatter(ball.nonStriker);
    // In cricket, a wide does not count as a ball faced; a no-ball does.
    if (ball.extras.type !== 'wide') {
      batter.balls += 1;
    }
    batter.runs += ball.runsOffBat;
    if (ball.runsOffBat === 4) batter.fours += 1;
    if (ball.runsOffBat === 6) batter.sixes += 1;

    const bowler = ensureBowler(ball.bowler);
    if (ball.isLegal) {
      bowler.legalBalls += 1;
    }
    // Byes and leg-byes are not charged against the bowler.
    if (ball.extras.type !== 'bye' && ball.extras.type !== 'leg-bye') {
      bowler.runs += ball.totalRuns;
    }

    if (ball.isWicket) {
      wickets += 1;
      const outName = ball.dismissedPlayer ?? ball.batter;
      const dismissed = ensureBatter(outName);
      dismissed.out = true;
      dismissed.dismissal = ball.fielder
        ? `${ball.wicketType ?? 'out'} (${ball.fielder})`
        : (ball.wicketType ?? 'out');

      if (ball.wicketType !== 'run-out') {
        bowler.wickets += 1;
      }
    }
  }

  for (const batter of batterMap.values()) {
    batter.strikeRate = batter.balls === 0 ? 0 : round2((batter.runs * 100) / batter.balls);
  }
  for (const bowler of bowlerMap.values()) {
    bowler.overs = formatOvers(bowler.legalBalls);
    bowler.economy =
      bowler.legalBalls === 0 ? 0 : round2((bowler.runs * 6) / bowler.legalBalls);
  }

  const lastBall = balls[balls.length - 1];
  const currentOverNumber = lastBall ? lastBall.over : 1;
  const overStrip = lastBall
    ? balls.filter((b) => b.over === lastBall.over).map(formatOverStripToken)
    : [];

  // Compute current striker/non-striker after the last delivery
  let striker: string | null = null;
  let nonStriker: string | null = null;
  let currentBowler: string | null = null;
  if (lastBall) {
    striker = lastBall.batter;
    nonStriker = lastBall.nonStriker;
    currentBowler = lastBall.bowler;

    const runsForSwap =
      lastBall.extras.type === 'wide'
        ? Math.max(0, lastBall.extras.runs - 1)
        : lastBall.extras.type === 'bye' || lastBall.extras.type === 'leg-bye'
          ? lastBall.extras.runs
          : lastBall.runsOffBat;

    if (!lastBall.isWicket && runsForSwap % 2 === 1) {
      [striker, nonStriker] = [nonStriker, striker];
    }
    if (lastBall.isLegal && legalBalls > 0 && legalBalls % 6 === 0) {
      [striker, nonStriker] = [nonStriker, striker];
    }
  }

  const maxBalls = oversLimit * 6;
  const isAllOut = wickets >= 10;
  const isTargetChased = target !== null && runs >= target;
  const isInningsComplete = isAllOut || isTargetChased || legalBalls >= maxBalls;
  const runRate = legalBalls === 0 ? 0 : round2((runs * 6) / legalBalls);

  const snapshot: InningsSnapshot = {
    innings,
    battingTeam: lastBall?.battingTeam ?? '',
    bowlingTeam: lastBall?.bowlingTeam ?? '',
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate,
    extras,
  };

  return {
    snapshot,
    batters: Array.from(batterMap.values()),
    bowlers: Array.from(bowlerMap.values()),
    overStrip,
    currentOverNumber,
    striker,
    nonStriker,
    currentBowler,
    isAllOut,
    isTargetChased,
    isInningsComplete,
  };
}

/**
 * Single pure function deriving the entire scoreboard from stored balls (current cycle).
 */
export function deriveScoreboard(
  balls: ScoreboardBallInput[],
  options: DeriveScoreboardOptions = {},
): Scoreboard {
  const oversLimit = options.oversLimit ?? 20;
  const sorted = [...balls].sort((a, b) => a.seq - b.seq);

  if (sorted.length === 0) {
    return {
      innings: 1,
      battingTeam: options.defaultBattingTeam ?? '',
      bowlingTeam: options.defaultBowlingTeam ?? '',
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: 0,
      extras: 0,
      target: null,
      requiredRate: null,
      runsNeeded: null,
      ballsRemaining: null,
      isAllOut: false,
      isTargetChased: false,
      isInningsComplete: false,
      isMatchComplete: false,
      resultText: null,
      striker: null,
      nonStriker: null,
      currentBowler: null,
      overStrip: [],
      currentOverNumber: 1,
      batters: [],
      bowlers: [],
      innings1: null,
    };
  }

  const innings1Balls = sorted.filter((b) => b.innings === 1);
  const innings2Balls = sorted.filter((b) => b.innings === 2);

  const inn1 = summarizeInnings(innings1Balls, 1, oversLimit, null);
  const maxBalls = oversLimit * 6;

  if (innings2Balls.length === 0) {
    return {
      innings: 1,
      battingTeam: inn1.snapshot.battingTeam || options.defaultBattingTeam || '',
      bowlingTeam: inn1.snapshot.bowlingTeam || options.defaultBowlingTeam || '',
      runs: inn1.snapshot.runs,
      wickets: inn1.snapshot.wickets,
      legalBalls: inn1.snapshot.legalBalls,
      overs: inn1.snapshot.overs,
      runRate: inn1.snapshot.runRate,
      extras: inn1.snapshot.extras,
      target: null,
      requiredRate: null,
      runsNeeded: null,
      ballsRemaining: maxBalls - inn1.snapshot.legalBalls,
      isAllOut: inn1.isAllOut,
      isTargetChased: false,
      isInningsComplete: inn1.isInningsComplete,
      isMatchComplete: false,
      resultText: null,
      striker: inn1.striker,
      nonStriker: inn1.nonStriker,
      currentBowler: inn1.currentBowler,
      overStrip: inn1.overStrip,
      currentOverNumber: inn1.currentOverNumber,
      batters: inn1.batters,
      bowlers: inn1.bowlers,
      innings1: inn1.isInningsComplete ? inn1.snapshot : null,
    };
  }

  const target = inn1.snapshot.runs + 1;
  const inn2 = summarizeInnings(innings2Balls, 2, oversLimit, target);
  const runsNeeded = Math.max(0, target - inn2.snapshot.runs);
  const ballsRemaining = Math.max(0, maxBalls - inn2.snapshot.legalBalls);
  const requiredRate =
    inn2.isTargetChased
      ? 0
      : ballsRemaining === 0
        ? null
        : round2((runsNeeded * 6) / ballsRemaining);

  const isMatchComplete = inn2.isInningsComplete;
  let resultText: string | null = null;
  if (isMatchComplete) {
    if (inn2.isTargetChased) {
      resultText = `${inn2.snapshot.battingTeam} won by ${10 - inn2.snapshot.wickets} wicket${10 - inn2.snapshot.wickets === 1 ? '' : 's'}`;
    } else if (inn2.snapshot.runs === inn1.snapshot.runs) {
      resultText = 'Match tied';
    } else {
      const margin = inn1.snapshot.runs - inn2.snapshot.runs;
      resultText = `${inn1.snapshot.battingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
    }
  }

  return {
    innings: 2,
    battingTeam: inn2.snapshot.battingTeam || options.defaultBowlingTeam || '',
    bowlingTeam: inn2.snapshot.bowlingTeam || options.defaultBattingTeam || '',
    runs: inn2.snapshot.runs,
    wickets: inn2.snapshot.wickets,
    legalBalls: inn2.snapshot.legalBalls,
    overs: inn2.snapshot.overs,
    runRate: inn2.snapshot.runRate,
    extras: inn2.snapshot.extras,
    target,
    requiredRate,
    runsNeeded,
    ballsRemaining,
    isAllOut: inn2.isAllOut,
    isTargetChased: inn2.isTargetChased,
    isInningsComplete: inn2.isInningsComplete,
    isMatchComplete,
    resultText,
    striker: inn2.striker,
    nonStriker: inn2.nonStriker,
    currentBowler: inn2.currentBowler,
    overStrip: inn2.overStrip,
    currentOverNumber: inn2.currentOverNumber,
    batters: inn2.batters,
    bowlers: inn2.bowlers,
    innings1: inn1.snapshot,
  };
}

export function getOpenPredictionWindow(
  scoreboard: Pick<Scoreboard, 'innings' | 'legalBalls' | 'isInningsComplete' | 'isMatchComplete'>,
  oversLimit = 20,
  closedState?: { closedInnings: 1 | 2; closedThroughOver: number },
): { innings: 1 | 2; over: number } {
  if (scoreboard.isMatchComplete) {
    return { innings: 1, over: 1 };
  }
  if (scoreboard.isInningsComplete) {
    return scoreboard.innings === 1 ? { innings: 2, over: 1 } : { innings: 1, over: 1 };
  }
  if (closedState && closedState.closedInnings === scoreboard.innings) {
    const nextOver = closedState.closedThroughOver + 1;
    if (nextOver > oversLimit) {
      return scoreboard.innings === 1 ? { innings: 2, over: 1 } : { innings: 1, over: 1 };
    }
    return { innings: scoreboard.innings, over: nextOver };
  }
  if (scoreboard.legalBalls === 0 && (!closedState || closedState.closedThroughOver === 0)) {
    return { innings: scoreboard.innings, over: 1 };
  }
  const completedOvers = Math.floor(scoreboard.legalBalls / 6);
  const nextOver = completedOvers + 2;
  if (nextOver > oversLimit) {
    return scoreboard.innings === 1 ? { innings: 2, over: 1 } : { innings: 1, over: 1 };
  }
  return { innings: scoreboard.innings, over: nextOver };
}
