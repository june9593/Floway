import { expect, test } from 'vitest';

import { toModelsDevInfo } from '../src/models-dev-info.ts';
import type { PublicModel } from '@floway-dev/gateway-contracts';

const model = (overrides: Partial<PublicModel> = {}): PublicModel => ({
  id: 'model',
  object: 'model',
  type: 'model',
  display_name: 'Model',
  kind: 'chat',
  limits: {},
  endpoints: { openaiResponses: {} },
  opaqueBlobCompatibilityScope: { bindToUpstream: true },
  ...overrides,
});

test('restates limits, modalities and open reasoning efforts without changing the model', () => {
  const source = model({
    limits: { max_context_window_tokens: 1_000_000, max_prompt_tokens: 900_000, max_output_tokens: 100_000 },
    chat: {
      modalities: { input: ['text', 'image', 'audio'], output: ['text'] },
      reasoning: { effort: { supported: ['low', 'future-effort'], default: 'low' } },
    },
  });
  expect(toModelsDevInfo(source)).toEqual({
    meta: {
      capabilities: { vision: true, vision_source: 'upstream' },
      models_dev: {
        name: 'Model',
        limit: { context: 1_000_000, input: 900_000, output: 100_000 },
        modalities: { input: ['text', 'image', 'audio'], output: ['text'] },
        reasoning: true,
        reasoning_options: [{ type: 'effort', values: ['low', 'future-effort'] }],
      },
    },
  });
  expect(source.info).toBeUndefined();
});

test('distinguishes known text-only input from unknown capabilities', () => {
  expect(toModelsDevInfo(model({
    chat: { modalities: { input: ['text'], output: ['text'] } },
  })).meta.capabilities).toEqual({ vision: false, vision_source: 'upstream' });
  expect(toModelsDevInfo(model())).toEqual({ meta: { models_dev: { name: 'Model' } } });
});

test('restates budget reasoning and adaptive reasoning without inventing options', () => {
  expect(toModelsDevInfo(model({
    chat: { reasoning: { budget_tokens: { min: 1024, max: 32_000 } } },
  })).meta.models_dev).toEqual({
    name: 'Model',
    reasoning: true,
    reasoning_options: [{ type: 'budget_tokens', min: 1024, max: 32_000 }],
  });
  expect(toModelsDevInfo(model({
    chat: { reasoning: { adaptive: true } },
  })).meta.models_dev).toEqual({ name: 'Model', reasoning: true });
});
