import { beforeEach, test } from 'vitest';

import { currentHour } from '../../../../src/data-plane/shared/telemetry/hour.ts';
import { fetchPageAndRecordUsage } from '../../../../src/data-plane/tools/web-search/fetch-page.ts';
import { WEB_SEARCH_KEY_HOURLY_LIMIT } from '../../../../src/data-plane/tools/web-search/rate-limit.ts';
import type { WebSearchFetchPageResult, WebSearchBackend } from '../../../../src/data-plane/tools/web-search/types.ts';
import { initRepo } from '../../../../src/repo/index.ts';
import { InMemoryRepo } from '../../../repo/memory.ts';
import { assertEquals, assertRejects } from '@floway-dev/test-utils';

const okResult: WebSearchFetchPageResult = { type: 'ok', pages: [], failures: [] };

const stubUpstream = (result: WebSearchFetchPageResult): WebSearchBackend => ({
  search: () => Promise.reject(new Error('search should not be called from fetch-page test')),
  fetchPage: () => Promise.resolve(result),
});

let repo: InMemoryRepo;

beforeEach(() => {
  repo = new InMemoryRepo();
  initRepo(repo);
});

test('fetchPageAndRecordUsage records once per URL (one row, requests=N) on a multi-URL batch', async () => {
  await fetchPageAndRecordUsage({
    backend: stubUpstream(okResult),
    backendName: 'tavily',
    keyId: 'k1',
    request: { urls: ['https://a.com', 'https://b.com', 'https://c.com'] },
  });

  const records = await repo.webSearchUsage.listAll();
  assertEquals(records.length, 1);
  assertEquals(records[0].requests, 3);
});

test('fetchPageAndRecordUsage rethrows AND records when provider call throws (try/finally semantics)', async () => {
  const throwing: WebSearchBackend = {
    search: () => Promise.reject(new Error('search should not be called from fetch-page test')),
    fetchPage: () => Promise.reject(new Error('network down')),
  };

  await assertRejects(
    () => fetchPageAndRecordUsage({
      backend: throwing,
      backendName: 'tavily',
      keyId: 'k1',
      request: { urls: ['https://a.com'] },
    }),
    Error,
    'network down',
  );

  const records = await repo.webSearchUsage.listAll();
  assertEquals(records.length, 1);
  assertEquals(records[0].requests, 1);
});

test('fetchPageAndRecordUsage rejects without calling backend or recording when batch exceeds rate limit', async () => {
  await repo.webSearchUsage.set({
    backend: 'microsoft-web-iq',
    keyId: 'k_limited',
    action: 'search',
    hour: currentHour(),
    requests: WEB_SEARCH_KEY_HOURLY_LIMIT - 1,
  });

  let backendCalled = false;
  const result = await fetchPageAndRecordUsage({
    backend: {
      search: () => Promise.reject(new Error('search should not be called')),
      fetchPage: () => {
        backendCalled = true;
        return Promise.resolve(okResult);
      },
    },
    backendName: 'microsoft-web-iq',
    keyId: 'k_limited',
    request: { urls: ['https://a.com', 'https://b.com'] },
  });

  assertEquals(backendCalled, false);
  assertEquals(result.type, 'error');
  if (result.type === 'error') {
    assertEquals(result.errorCode, 'too_many_requests');
  }
  const records = await repo.webSearchUsage.listAll();
  assertEquals(records.length, 1);
  assertEquals(records[0].requests, WEB_SEARCH_KEY_HOURLY_LIMIT - 1);
});
