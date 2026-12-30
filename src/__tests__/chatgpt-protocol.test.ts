import { describe, expect, it } from 'vitest';
import {
  chatgptPlanPayload,
  assertChatGPTPlanModel,
  chatgptPlanFailure,
  ChatGPTReasoningReplay,
} from '../chatgptProtocol';
import { CHATGPT_RESPONSES } from '../chatgptOAuth';
import { mapGeminiToResponses } from '../proxy/translators/responses';
import { accountId } from './helpers/chatgpt-fixture';

describe('ChatGPT subscription Responses profile', () => {
  it('replays opaque reasoning only for matching structured conversation/account and exact completed call', () => {
    const replay = new ChatGPTReasoningReplay();
    const call = { type: 'function_call', call_id: 'call', name: 'fixture', arguments: '{}' };
    const reasoning = { type: 'reasoning', id: 'reasoning', encrypted_content: 'opaque-fixture' };
    replay.remember('account-A/conversation-A', [reasoning, call], 100);
    expect(replay.restore('account-A/conversation-A', [call], 101)).toHaveLength(2);
    expect(replay.restore('account-A/conversation-B', [call], 101)).toEqual([call]);
    expect(replay.restore(undefined, [call], 101)).toEqual([call]);
    expect(
      replay.restore('account-A/conversation-A', [{ ...call, arguments: '{"different":true}' }], 101),
    ).toHaveLength(1);
    expect(replay.restore('account-A/conversation-A', [call], 1_000_000)).toEqual([call]);
    replay.clear();
    expect(replay.restore('account-A/conversation-A', [call], 101)).toEqual([call]);
  });
  it('retains native instructions, complete history and function IDs while isolating subscription constraints', () => {
    const input = mapGeminiToResponses(
      {
        systemInstruction: { parts: [{ text: 'Keep native agent rules.' }] },
        contents: [
          { role: 'user', parts: [{ text: 'Inspect only.' }] },
          {
            role: 'model',
            parts: [{ functionCall: { name: 'read_file', args: { path: 'fixture' }, id: 'call_fixture' } }],
          },
          {
            role: 'user',
            parts: [
              { functionResponse: { name: 'read_file', response: { text: 'fixture result' }, id: 'call_fixture' } },
            ],
          },
        ],
        tools: [
          {
            functionDeclarations: [{ name: 'read_file', description: 'Read fixture', parameters: { type: 'object' } }],
          },
        ],
      } as never,
      'gpt-fixture',
    );
    const before = JSON.stringify(input);
    const result = chatgptPlanPayload({
      ...input,
      max_output_tokens: 4000,
      temperature: 0.1,
      previous_response_id: 'no-storage',
      store: true,
      stream: false,
    });
    expect(result.instructions).toContain('Keep native agent rules.');
    expect(result.store).toBe(false);
    expect(result.stream).toBe(true);
    expect(result.max_output_tokens).toBeUndefined();
    expect(result.previous_response_id).toBeUndefined();
    expect(result.temperature).toBeUndefined();
    expect(result.tools[0].type).toBe('namespace');
    expect(result.tools[0].tools[0].name).toBe('read_file');
    expect(JSON.stringify(result.input)).toContain('fixture result');
    expect(JSON.stringify(input)).toBe(before);
  });
  it('rejects endpoint, API key, header and TLS overrides before acquiring credentials', () => {
    const model = { apiUrl: CHATGPT_RESPONSES, apiFormat: 'responses', chatgptAccountId: accountId };
    expect(() => assertChatGPTPlanModel(model)).not.toThrow();
    for (const override of [
      { apiUrl: 'https://attacker.example/responses' },
      { apiKey: 'some-key' },
      { customHeaders: { Authorization: 'override' } },
      { allowUnauthorized: true },
      { apiFormat: 'openai' },
      { extraBody: { input: [] } },
    ])
      expect(() => assertChatGPTPlanModel({ ...model, ...override })).toThrow();
  });
  it('reports exhausted shared usage separately from authentication and preserves its code', () => {
    expect(chatgptPlanFailure(429, { error: { code: 'subscription_sharing_usage_limit_exceeded' } })).toMatchObject({
      status: 429,
      code: 'subscription_sharing_usage_limit_exceeded',
    });
    expect(chatgptPlanFailure(401, {}).message).toContain('Reconnect');
    expect(chatgptPlanFailure(403, {}).message).toContain('policy');
  });
});
