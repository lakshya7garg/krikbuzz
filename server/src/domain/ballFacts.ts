import crypto from 'node:crypto';
import type { BallExtras, BallMoment, ExtraType, WicketType } from '../models/Ball.js';

export interface BallFactsInput {
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  battingTeam: string;
  bowlingTeam: string;
  batter: string;
  nonStriker: string;
  bowler: string;
  isLegal: boolean;
  runsOffBat: number;
  extras: BallExtras;
  totalRuns: number;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  fielder: string | null;
  moment: BallMoment;
}

/**
 * Cricket ball label: 4th ball of over 7 (over=7, ballInOver=4) -> "6.4".
 */
export function formatBallLabel(over: number, ballInOver: number): string {
  return `${Math.max(0, over - 1)}.${ballInOver}`;
}

/**
 * Cricket overs display from legal balls only: 40 legal balls -> "6.4".
 */
export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function determineMoment(runsOffBat: number, isWicket: boolean): BallMoment {
  if (isWicket) return 'wicket';
  if (runsOffBat === 6) return 'six';
  if (runsOffBat === 4) return 'four';
  return 'none';
}

export function formatOverStripToken(ball: {
  isWicket: boolean;
  extras: { type: ExtraType; runs: number };
  runsOffBat: number;
  totalRuns: number;
}): string {
  if (ball.isWicket) {
    return ball.totalRuns > 0 ? `W+${ball.totalRuns}` : 'W';
  }
  switch (ball.extras.type) {
    case 'wide':
      return ball.extras.runs > 1 ? `Wd+${ball.extras.runs - 1}` : 'Wd';
    case 'no-ball':
      return ball.runsOffBat > 0 ? `Nb+${ball.runsOffBat}` : 'Nb';
    case 'bye':
      return `B${ball.extras.runs}`;
    case 'leg-bye':
      return `LB${ball.extras.runs}`;
    default:
      return String(ball.runsOffBat);
  }
}

export function computeFactsHash(facts: BallFactsInput): string {
  const canonical = {
    innings: facts.innings,
    over: facts.over,
    ballInOver: facts.ballInOver,
    battingTeam: facts.battingTeam,
    bowlingTeam: facts.bowlingTeam,
    batter: facts.batter,
    bowler: facts.bowler,
    isLegal: facts.isLegal,
    runsOffBat: facts.runsOffBat,
    extrasType: facts.extras.type,
    extrasRuns: facts.extras.runs,
    totalRuns: facts.totalRuns,
    isWicket: facts.isWicket,
    wicketType: facts.wicketType,
    dismissedPlayer: facts.dismissedPlayer,
    fielder: facts.fielder,
    moment: facts.moment,
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/**
 * Instant, strictly factual template commentary line.
 * Never invents shot direction, fielding positions, or match narrative.
 */
export function buildTemplateLine(facts: BallFactsInput): string {
  const label = formatBallLabel(facts.over, facts.ballInOver);
  const runWord = (n: number) => (n === 1 ? 'run' : 'runs');

  if (facts.isWicket) {
    const how = facts.wicketType ?? 'out';
    const fielderNote = facts.fielder ? `, fielder ${facts.fielder}` : '';
    const who = facts.dismissedPlayer ?? facts.batter;
    return `${label}: ${facts.bowler} to ${facts.batter}, WICKET (${who} ${how}${fielderNote}), ${facts.totalRuns} ${runWord(facts.totalRuns)}.`;
  }

  if (facts.extras.type === 'wide') {
    return `${label}: ${facts.bowler} to ${facts.batter}, wide (${facts.extras.runs} ${runWord(facts.extras.runs)}).`;
  }

  if (facts.extras.type === 'no-ball') {
    const batNote =
      facts.runsOffBat > 0 ? `, ${facts.runsOffBat} off the bat` : '';
    return `${label}: ${facts.bowler} to ${facts.batter}, no-ball (${facts.totalRuns} ${runWord(facts.totalRuns)}${batNote}).`;
  }

  if (facts.extras.type === 'bye' || facts.extras.type === 'leg-bye') {
    return `${label}: ${facts.bowler} to ${facts.batter}, ${facts.extras.type} (${facts.extras.runs} ${runWord(facts.extras.runs)}).`;
  }

  if (facts.runsOffBat === 6) {
    return `${label}: ${facts.bowler} to ${facts.batter}, 6 runs (SIX).`;
  }

  if (facts.runsOffBat === 4) {
    return `${label}: ${facts.bowler} to ${facts.batter}, 4 runs (FOUR).`;
  }

  if (facts.runsOffBat === 0) {
    return `${label}: ${facts.bowler} to ${facts.batter}, no run.`;
  }

  return `${label}: ${facts.bowler} to ${facts.batter}, ${facts.runsOffBat} ${runWord(facts.runsOffBat)}.`;
}
