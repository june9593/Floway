import { test } from 'vitest';

import { runWebImageSearchAndRecordUsage, runWebSearchAndRecordUsage } from '../src/search.ts';
import type { WebSearchBackend } from '../src/types.ts';
import { currentHour } from '@floway-dev/gateway-contracts';
import { initRepo } from '@floway-dev/gateway-repo';
import { InMemoryRepo } from '@floway-dev/gateway-repo/testing';
import { assertEquals } from '@floway-dev/test-utils';

const stubUpstream = (search: WebSearchBackend['search']): WebSearchBackend => ({
  search,
  searchImages: () => Promise.reject(new Error('searchImages should not be called from search test')),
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

test('rejects an exhausted scoped API key before calling or recording the backend', async () => {
  const repo = new InMemoryRepo();
  await repo.webSearchUsage.set({
    backend: 'microsoft-web-iq', keyId: 'key_limited', action: 'search', hour: currentHour(), requests: 100,
  });
  let calls = 0;
  const result = await runWebSearchAndRecordUsage({
    repo,
    backendName: 'microsoft-web-iq',
    keyId: 'key_limited',
    request: { query: 'React' },
    backend: stubUpstream(() => {
      calls += 1;
      return Promise.resolve({ type: 'ok', results: [] });
    }),
  });
  assertEquals(calls, 0);
  assertEquals(result.type, 'error');
  if (result.type === 'error') assertEquals(result.errorCode, 'too_many_requests');
  assertEquals((await repo.webSearchUsage.listAll()).map(row => row.requests), [100]);
});

test('image search shares the API key cap with text search without calling or recording the backend', async () => {
  const repo = new InMemoryRepo();
  await repo.webSearchUsage.set({
    backend: 'tavily', keyId: 'key_limited', action: 'search', hour: currentHour(), requests: 100,
  });
  const result = await runWebImageSearchAndRecordUsage({
    repo,
    backendName: 'microsoft-web-iq',
    keyId: 'key_limited',
    request: { query: 'example images' },
    backend: stubUpstream(() => Promise.reject(new Error('unexpected search'))),
  });
  assertEquals(result.type, 'error');
  if (result.type === 'error') assertEquals(result.errorCode, 'too_many_requests');
  assertEquals((await repo.webSearchUsage.listAll()).map(row => row.requests), [100]);
});
