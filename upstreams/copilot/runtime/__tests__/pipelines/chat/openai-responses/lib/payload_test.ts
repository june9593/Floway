import { test } from 'vitest';

import {
  compressResponsesInlineImages,
  stripImageGenerationFromPayload,
  stripServiceTier,
  stripUnsupportedSampling,
} from '../../../../../src/pipelines/chat/openai-responses/lib/payload.ts';
import type { ImageProcessor } from '@floway-dev/platform';
import type { TextValue } from '@floway-dev/protocols/common';
import type {
  CanonicalOpenAIResponsesInputItem,
  CanonicalOpenAIResponsesPayload,
  OpenAIResponsesInputContent,
  OpenAIResponsesInputImage,
  OpenAIResponsesToolOutputContent,
} from '@floway-dev/protocols/openai-responses';
import { assert, assertEquals } from '@floway-dev/test-utils';

const fixedProcessor: ImageProcessor = {
  compressToWebp: () => Promise.resolve(new Uint8Array([1, 2, 3])),
};

const imageUrlOf = (item: CanonicalOpenAIResponsesInputItem<TextValue>): TextValue | null | undefined => {
  const content = item.type === 'message'
    ? item.content
    : item.type === 'function_call_output' || item.type === 'custom_tool_call_output' ? item.output : undefined;
  return Array.isArray(content) ? content.find(part => part.type === 'input_image')?.image_url : undefined;
};

const contentContainers = {
  message: (content: OpenAIResponsesInputContent[]): CanonicalOpenAIResponsesInputItem => ({ type: 'message', role: 'user', content }),
  function_output: (output: OpenAIResponsesToolOutputContent[]): CanonicalOpenAIResponsesInputItem => ({ type: 'function_call_output', call_id: 'call_function', output }),
};

test.each(Object.entries(contentContainers))('compressResponsesInlineImages compresses inline images copy-on-write in %s', async (_name, wrap) => {
  const textPart = { type: 'input_text' as const, text: 'look' };
  const imagePart: OpenAIResponsesInputImage = { type: 'input_image', image_url: 'data:image/png;base64,AAAA', detail: 'auto' };
  const sourceItem = wrap([textPart, imagePart]);
  const untouchedItem: CanonicalOpenAIResponsesInputItem = { type: 'function_call', call_id: 'call_unchanged', name: 'noop', arguments: '{}', status: 'completed' };
  const input: CanonicalOpenAIResponsesInputItem[] = [sourceItem, untouchedItem];

  const rewritten = await compressResponsesInlineImages(input, 'gpt-test', fixedProcessor);
  assertEquals(imageUrlOf(rewritten[0]!), 'data:image/webp;base64,AQID');
  assertEquals(imageUrlOf(sourceItem), 'data:image/png;base64,AAAA');
  assert(rewritten !== input);
  assert(rewritten[0] !== sourceItem);
  assert(rewritten[1] === untouchedItem);
});

test('compressResponsesInlineImages deduplicates identical data URLs and skips re-encoding on re-entry', async () => {
  let calls = 0;
  const processor: ImageProcessor = {
    compressToWebp: () => {
      calls += 1;
      return Promise.resolve(new Uint8Array([1, 2, 3]));
    },
  };

  const first = await compressResponsesInlineImages([
    {
      type: 'message',
      role: 'user',
      content: [
        { type: 'input_image', image_url: 'data:image/png;base64,AAAA', detail: 'auto' },
        { type: 'input_image', image_url: 'data:image/png;base64,AAAA', detail: 'auto' },
      ],
    },
    {
      type: 'function_call_output',
      call_id: 'call_1',
      output: [{ type: 'input_image', image_url: 'data:image/png;base64,AAAA', detail: 'high' }],
    },
    {
      type: 'custom_tool_call_output',
      call_id: 'call_custom',
      output: [{ type: 'input_image', image_url: 'data:image/png;base64,AAAA', detail: 'high' }],
    },
    {
      type: 'message',
      role: 'user',
      content: [{ type: 'input_image', image_url: 'data:image/png;base64,BBBB', detail: 'auto' }],
    },
  ], 'gpt-test', processor);
  assertEquals(calls, 2);

  // Re-entry with the compressed output skips re-encoding.
  const second = await compressResponsesInlineImages(first, 'gpt-test', processor);
  assertEquals(calls, 2);
  assertEquals(imageUrlOf(second[0]!), 'data:image/webp;base64,AQID');
});

test('stripServiceTier removes service_tier unconditionally', () => {
  const payload: CanonicalOpenAIResponsesPayload = { input: [], service_tier: 'priority' };
  const stripped = stripServiceTier(payload);
  assertEquals('service_tier' in stripped, false);
});

test.each(['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna'])('strips unsupported sampling with active reasoning on %s', modelId => {
  const payload: CanonicalOpenAIResponsesPayload = { input: [], temperature: 0, top_p: 1, reasoning: { effort: 'xhigh' } };
  const stripped = stripUnsupportedSampling(payload, modelId);
  assertEquals('temperature' in stripped, false);
  assertEquals('top_p' in stripped, false);
  assertEquals(payload.temperature, 0);
});

test('preserves disabled-reasoning sampling, default temperature and unrelated models', () => {
  const payload: CanonicalOpenAIResponsesPayload = { input: [], temperature: 0, top_p: 1, reasoning: { effort: 'none' } };
  assertEquals(stripUnsupportedSampling(payload, 'gpt-5.6-sol'), payload);
  assertEquals(stripUnsupportedSampling({ ...payload, reasoning: { effort: 'xhigh' } }, 'gpt-other').top_p, 1);
  const stripped = stripUnsupportedSampling({ ...payload, temperature: 1, reasoning: { effort: 'xhigh' } }, 'gpt-5.6-sol');
  assertEquals(stripped.temperature, 1);
  assertEquals('top_p' in stripped, false);
});

test('stripImageGenerationFromPayload strips image_generation tools and adjusts tool_choice safely', () => {
  const forced: CanonicalOpenAIResponsesPayload = {
    input: [{
      type: 'additional_tools', role: 'developer',
      tools: [
        { type: 'image_generation' },
        { type: 'function', name: 'lookup', parameters: {} },
      ],
    }],
    tool_choice: { type: 'image_generation' },
  };
  const forcedResult = stripImageGenerationFromPayload(forced);
  assertEquals(forcedResult.tool_choice, 'none');
  const forcedItem = forcedResult.input[0]!;
  assert(forcedItem.type === 'additional_tools');
  assertEquals(forcedItem.tools, [{ type: 'function', name: 'lookup', parameters: {} }]);

  const allowedAuto: CanonicalOpenAIResponsesPayload = {
    input: [{
      type: 'additional_tools', role: 'developer',
      tools: [
        { type: 'image_generation' },
        { type: 'function', name: 'lookup', parameters: {} },
      ],
    }],
    tool_choice: { type: 'allowed_tools', mode: 'auto', tools: [{ type: 'image_generation' }] },
  };
  assertEquals(stripImageGenerationFromPayload(allowedAuto).tool_choice, 'none');

  const allowedRequired: CanonicalOpenAIResponsesPayload = {
    input: [{
      type: 'additional_tools', role: 'developer',
      tools: [
        { type: 'image_generation' },
        { type: 'function', name: 'lookup', parameters: {} },
      ],
    }],
    tool_choice: {
      type: 'allowed_tools', mode: 'required',
      tools: [{ type: 'image_generation' }, { type: 'function', name: 'lookup' }],
    },
  };
  assertEquals(stripImageGenerationFromPayload(allowedRequired).tool_choice, {
    type: 'allowed_tools',
    mode: 'required',
    tools: [{ type: 'function', name: 'lookup' }],
  });
});
