import { beforeEach, test } from 'vitest';

import { fetchPageAndRecordUsage } from '../src/fetch-page.ts';
import type { WebSearchFetchPageResult, WebSearchBackend } from '../src/types.ts';
import { currentHour } from '@floway-dev/gateway-contracts';
import { initRepo } from '@floway-dev/gateway-repo';
import { InMemoryRepo } from '@floway-dev/gateway-repo/testing';
import { assertEquals, assertRejects } from '@floway-dev/test-utils';

const okResult: WebSearchFetchPageResult = { type: 'ok', pages: [], failures: [] };

const stubUpstream = (result: WebSearchFetchPageResult): WebSearchBackend => ({
  search: () => Promise.reject(new Error('search should not be called from fetch-page test')),
  searchImages: () => Promise.reject(new Error('searchImages should not be called from fetch-page test')),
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
    searchImages: () => Promise.reject(new Error('searchImages should not be called from fetch-page test')),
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

test('rejects a scoped multi-URL batch that would exceed the hourly cap without backend usage', async () => {
  const scopedRepo = new InMemoryRepo();
  await scopedRepo.webSearchUsage.set({
    backend: 'microsoft-web-iq', keyId: 'limited', action: 'search', hour: currentHour(), requests: 99,
  });
  let calls = 0;
  const result = await fetchPageAndRecordUsage({
    repo: scopedRepo,
    backend: {
      search: () => Promise.reject(new Error('unexpected search')),
      searchImages: () => Promise.reject(new Error('unexpected image search')),
      fetchPage: () => {
        calls += 1;
        return Promise.resolve(okResult);
      },
    },
    backendName: 'microsoft-web-iq',
    keyId: 'limited',
    request: { urls: ['https://a.example', 'https://b.example'] },
  });
  assertEquals(calls, 0);
  assertEquals(result.type, 'error');
  if (result.type === 'error') assertEquals(result.errorCode, 'too_many_requests');
  assertEquals((await scopedRepo.webSearchUsage.listAll()).map(row => row.requests), [99]);
});
