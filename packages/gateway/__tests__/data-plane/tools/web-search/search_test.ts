import { test } from 'vitest';

import { currentHour } from '../../../../src/data-plane/shared/telemetry/hour.ts';
import { WEB_SEARCH_KEY_HOURLY_LIMIT } from '../../../../src/data-plane/tools/web-search/rate-limit.ts';
import { runWebSearchAndRecordUsage } from '../../../../src/data-plane/tools/web-search/search.ts';
import type { WebSearchBackend } from '../../../../src/data-plane/tools/web-search/types.ts';
import { initRepo } from '../../../../src/repo/index.ts';
import { InMemoryRepo } from '../../../repo/memory.ts';
import { assertEquals } from '@floway-dev/test-utils';

const stubUpstream = (search: WebSearchBackend['search']): WebSearchBackend => ({
  search,
  fetchPage: () => Promise.reject(new Error('fetchPage should not be called from search test')),
});

test('runWebSearchAndRecordUsage returns provider result when recording fails', async () => {
  const repo = new InMemoryRepo();
  repo.webSearchUsage.record = () => Promise.reject(new Error('write failed'));
  initRepo(repo);

  const originalConsoleError = console.error;
  console.error = () => {};

  let result: Awaited<ReturnType<typeof runWebSearchAndRecordUsage>> | undefined;
  try {
    result = await runWebSearchAndRecordUsage({
      backendName: 'tavily',
      keyId: 'key_d',
      request: { query: 'React' },
      backend: stubUpstream(() => Promise.resolve({ type: 'ok', results: [] })),
    });
  } finally {
    console.error = originalConsoleError;
  }

  assertEquals(result, { type: 'ok', results: [] });
});

test('runWebSearchAndRecordUsage rejects without calling backend or recording when rate limit is exceeded', async () => {
  const repo = new InMemoryRepo();
  initRepo(repo);
  await repo.webSearchUsage.set({
    backend: 'microsoft-web-iq',
    keyId: 'key_limited',
    action: 'search',
    hour: currentHour(),
    requests: WEB_SEARCH_KEY_HOURLY_LIMIT,
  });

  let backendCalled = false;
  const result = await runWebSearchAndRecordUsage({
    backendName: 'microsoft-web-iq',
    keyId: 'key_limited',
    request: { query: 'React' },
    backend: stubUpstream(() => {
      backendCalled = true;
      return Promise.resolve({ type: 'ok', results: [] });
    }),
  });

  assertEquals(backendCalled, false);
  assertEquals(result.type, 'error');
  if (result.type === 'error') {
    assertEquals(result.errorCode, 'too_many_requests');
  }
  const records = await repo.webSearchUsage.listAll();
  assertEquals(records.length, 1);
  assertEquals(records[0].requests, WEB_SEARCH_KEY_HOURLY_LIMIT);
});
