import { checkWebSearchKeyRateLimit } from './rate-limit.ts';
import type { WebSearchBackend, WebSearchBackendName, WebSearchBackendRequest, WebSearchBackendResult } from './types.ts';
import { recordWebSearchUsage } from './usage.ts';
import type { Repo } from '@floway-dev/gateway-repo';

export const runWebSearchAndRecordUsage = async (opts: {
  backend: WebSearchBackend;
  backendName: WebSearchBackendName;
  keyId: string;
  request: WebSearchBackendRequest;
  repo?: Repo;
}): Promise<WebSearchBackendResult> => {
  const limit = await checkWebSearchKeyRateLimit({
    keyId: opts.keyId,
    ...(opts.repo !== undefined ? { repo: opts.repo } : {}),
  });
  if (!limit.allowed) return { type: 'error', errorCode: limit.errorCode, message: limit.message };

  try {
    return await opts.backend.search(opts.request);
  } finally {
    // Telemetry must never mask the backend result; log and swallow
    // recording failures.
    try {
      await recordWebSearchUsage({
        backend: opts.backendName,
        keyId: opts.keyId,
        action: 'search',
        ...(opts.repo !== undefined ? { repo: opts.repo } : {}),
      });
    } catch (error) {
      console.error('Web search usage record error:', error);
    }
  }
};
