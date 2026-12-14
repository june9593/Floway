import type { WebSearchBackendErrorCode } from './types.ts';
import { getRepo, type Repo } from '@floway-dev/gateway-repo';

export const WEB_SEARCH_KEY_HOURLY_LIMIT = 100;
export const WEB_SEARCH_KEY_DAILY_LIMIT = 500;

const HOUR_MS = 3_600_000;
const ROLLING_DAY_HOURS = 24;
const formatUtcHour = (timestampMs: number): string => new Date(timestampMs).toISOString().slice(0, 13);

export type WebSearchKeyRateLimitResult =
  | { allowed: true }
  | { allowed: false; errorCode: WebSearchBackendErrorCode; message: string };

export const checkWebSearchKeyRateLimit = async (args: {
  keyId: string;
  requests?: number;
  now?: Date;
  repo?: Repo;
}): Promise<WebSearchKeyRateLimitResult> => {
  const requested = args.requests ?? 1;
  if (requested <= 0) return { allowed: true };

  const nowMs = (args.now ?? new Date()).getTime();
  const currentHourStartMs = Math.floor(nowMs / HOUR_MS) * HOUR_MS;
  const currentBucket = formatUtcHour(currentHourStartMs);
  const windowStart = formatUtcHour(currentHourStartMs - (ROLLING_DAY_HOURS - 1) * HOUR_MS);
  const windowEnd = formatUtcHour(currentHourStartMs + HOUR_MS);
  const records = await (args.repo ?? getRepo()).webSearchUsage.query({
    keyId: args.keyId,
    start: windowStart,
    end: windowEnd,
  });

  let hourlyUsed = 0;
  let dailyUsed = 0;
  for (const record of records) {
    dailyUsed += record.requests;
    if (record.hour === currentBucket) hourlyUsed += record.requests;
  }

  if (hourlyUsed + requested > WEB_SEARCH_KEY_HOURLY_LIMIT) {
    return {
      allowed: false,
      errorCode: 'too_many_requests',
      message: `Web search hourly limit (${WEB_SEARCH_KEY_HOURLY_LIMIT}/hour) exceeded for this API key (used ${hourlyUsed} in the current hour).`,
    };
  }
  if (dailyUsed + requested > WEB_SEARCH_KEY_DAILY_LIMIT) {
    return {
      allowed: false,
      errorCode: 'too_many_requests',
      message: `Web search 24-hour limit (${WEB_SEARCH_KEY_DAILY_LIMIT}/24h) exceeded for this API key (used ${dailyUsed} in the last 24 hours).`,
    };
  }
  return { allowed: true };
};
