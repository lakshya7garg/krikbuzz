import type { PredictionBucket } from '../models/Prediction.js';

const BUCKET_ORDER: PredictionBucket[] = ['0-5', '6-10', '11+'];

export function getRunBucket(totalRuns: number): PredictionBucket {
  if (totalRuns <= 5) return '0-5';
  if (totalRuns <= 10) return '6-10';
  return '11+';
}

export function scorePredictionBucket(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): 10 | 3 | 0 {
  if (predicted === actual) return 10;
  const diff = Math.abs(BUCKET_ORDER.indexOf(predicted) - BUCKET_ORDER.indexOf(actual));
  return diff === 1 ? 3 : 0;
}
