import { beforeEach, test } from 'vitest';

import { checkWebSearchKeyRateLimit } from '../src/rate-limit.ts';
import { InMemoryRepo } from '@floway-dev/gateway-repo/testing';
import { assertEquals } from '@floway-dev/test-utils';

let repo: InMemoryRepo;
beforeEach(() => {
  repo = new InMemoryRepo();
});

test('enforces the hourly cap across actions and backends while isolating API keys', async () => {
  const now = new Date('2026-12-06T18:35:00Z');
  await repo.webSearchUsage.set({ backend: 'microsoft-web-iq', keyId: 'key_a', action: 'search', hour: '2026-12-06T18', requests: 80 });
  await repo.webSearchUsage.set({ backend: 'tavily', keyId: 'key_a', action: 'fetch_page', hour: '2026-12-06T18', requests: 19 });
  await repo.webSearchUsage.set({ backend: 'microsoft-web-iq', keyId: 'other', action: 'search', hour: '2026-12-06T18', requests: 500 });
  assertEquals(await checkWebSearchKeyRateLimit({ keyId: 'key_a', requests: 1, now, repo }), { allowed: true });
  const blocked = await checkWebSearchKeyRateLimit({ keyId: 'key_a', requests: 2, now, repo });
  assertEquals(blocked.allowed, false);
  if (!blocked.allowed) {
    assertEquals(blocked.errorCode, 'too_many_requests');
    assertEquals(blocked.message.includes('hourly limit'), true);
  }
});

test('enforces the 24-hour cap and excludes buckets older than the rolling window', async () => {
  const now = new Date('2026-12-06T18:35:00Z');
  await repo.webSearchUsage.set({ backend: 'microsoft-web-iq', keyId: 'key_a', action: 'search', hour: '2026-12-05T18', requests: 200 });
  await repo.webSearchUsage.set({ backend: 'microsoft-web-iq', keyId: 'key_a', action: 'search', hour: '2026-12-05T19', requests: 200 });
  await repo.webSearchUsage.set({ backend: 'microsoft-web-iq', keyId: 'key_a', action: 'fetch_page', hour: '2026-12-06T10', requests: 289 });
  await repo.webSearchUsage.set({ backend: 'microsoft-web-iq', keyId: 'key_a', action: 'search', hour: '2026-12-06T18', requests: 10 });
  assertEquals(await checkWebSearchKeyRateLimit({ keyId: 'key_a', requests: 1, now, repo }), { allowed: true });
  const blocked = await checkWebSearchKeyRateLimit({ keyId: 'key_a', requests: 2, now, repo });
  assertEquals(blocked.allowed, false);
  if (!blocked.allowed) {
    assertEquals(blocked.errorCode, 'too_many_requests');
    assertEquals(blocked.message.includes('24-hour limit'), true);
  }
});
