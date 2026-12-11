import { beforeEach, test } from 'vitest';

import {
  checkWebSearchKeyRateLimit,
  WEB_SEARCH_KEY_DAILY_LIMIT,
  WEB_SEARCH_KEY_HOURLY_LIMIT,
} from '../../../../src/data-plane/tools/web-search/rate-limit.ts';
import { initRepo } from '../../../../src/repo/index.ts';
import { InMemoryRepo } from '../../../repo/memory.ts';
import { assertEquals } from '@floway-dev/test-utils';

let repo: InMemoryRepo;

beforeEach(() => {
  repo = new InMemoryRepo();
  initRepo(repo);
});

test('checkWebSearchKeyRateLimit enforces the per-key hourly limit across actions and backends', async () => {
  const now = new Date('2026-12-06T18:35:00Z');
  await repo.webSearchUsage.set({ backend: 'microsoft-web-iq', keyId: 'key_a', action: 'search', hour: '2026-12-06T18', requests: 80 });
  await repo.webSearchUsage.set({ backend: 'tavily', keyId: 'key_a', action: 'fetch_page', hour: '2026-12-06T18', requests: WEB_SEARCH_KEY_HOURLY_LIMIT - 81 });
  await repo.webSearchUsage.set({ backend: 'microsoft-web-iq', keyId: 'key_other', action: 'search', hour: '2026-12-06T18', requests: 500 });

  assertEquals(await checkWebSearchKeyRateLimit({ keyId: 'key_a', requests: 1, now }), { allowed: true });

  const blocked = await checkWebSearchKeyRateLimit({ keyId: 'key_a', requests: 2, now });
  assertEquals(blocked.allowed, false);
  if (!blocked.allowed) {
    assertEquals(blocked.errorCode, 'too_many_requests');
    assertEquals(blocked.message.includes('hourly limit'), true);
  }
});

test('checkWebSearchKeyRateLimit enforces the rolling 24-hour limit and excludes buckets older than 24 hours', async () => {
  const now = new Date('2026-12-06T18:35:00Z');
  // 24 hours ago (2026-12-05T18) is outside the rolling 24-hour window [12-05T19, 12-06T19).
  await repo.webSearchUsage.set({ backend: 'microsoft-web-iq', keyId: 'key_a', action: 'search', hour: '2026-12-05T18', requests: 200 });
  // Spread prior-hour usage across the rolling 24-hour window while keeping
  // the current hour well below the hourly limit so only the 24-hour cap trips.
  await repo.webSearchUsage.set({ backend: 'microsoft-web-iq', keyId: 'key_a', action: 'search', hour: '2026-12-05T19', requests: 200 });
  await repo.webSearchUsage.set({ backend: 'microsoft-web-iq', keyId: 'key_a', action: 'fetch_page', hour: '2026-12-06T10', requests: WEB_SEARCH_KEY_DAILY_LIMIT - 211 });
  await repo.webSearchUsage.set({ backend: 'microsoft-web-iq', keyId: 'key_a', action: 'search', hour: '2026-12-06T18', requests: 10 });

  assertEquals(await checkWebSearchKeyRateLimit({ keyId: 'key_a', requests: 1, now }), { allowed: true });

  const blocked = await checkWebSearchKeyRateLimit({ keyId: 'key_a', requests: 2, now });
  assertEquals(blocked.allowed, false);
  if (!blocked.allowed) {
    assertEquals(blocked.errorCode, 'too_many_requests');
    assertEquals(blocked.message.includes('24-hour limit'), true);
  }
});
