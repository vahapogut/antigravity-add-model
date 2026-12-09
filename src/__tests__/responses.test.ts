import { afterEach, describe, expect, it } from 'vitest';
import {
  mapGeminiToResponses,
  mapResponsesChunkToGemini,
  mapResponsesToGemini,
  toResponsesInput,
} from '../proxy/translators/responses';
import { activeStreamContexts } from '../proxy/shared';
import { applyRequestOptions } from '../proxy/requestOptions';

afterEach(() => activeStreamContexts.clear());

describe('OpenAI Responses translator', () => {
  it('converts system text, images, tools and tool history into Responses input items', () => {
    const request = mapGeminiToResponses(
      {
        systemInstruction: { parts: [{ text: 'System rules' }] },
        contents: [
          {
            role: 'user',
            parts: [{ text: 'Inspect this' }, { inlineData: { mimeType: 'image/png', data: 'aGVsbG8=' } }],
          },
          { role: 'model', parts: [{ functionCall: { id: 'call-1', name: 'lookup', args: { key: 'a' } } }] },
          { role: 'user', parts: [{ functionResponse: { id: 'call-1', name: 'lookup', response: { value: 1 } } }] },
        ],
        tools: [
          {
            functionDeclarations: [
              {
                name: 'lookup',
                description: 'Look up a value',
                parameters: { type: 'object', properties: { key: { type: 'string' } } },
              },
            ],
          },
        ],
        generationConfig: { maxOutputTokens: 123 },
      },
      'gpt-test',
      'responses-request',
    );

    expect(request).toMatchObject({
      model: 'gpt-test',
      instructions: 'System rules',
      max_output_tokens: 123,
      tools: [{ type: 'function', name: 'lookup', description: 'Look up a value' }],
    });
    expect(request).not.toHaveProperty('messages');
    expect(request.input[0]).toMatchObject({
      type: 'message',
      role: 'user',
      content: [
        { type: 'input_text', text: 'Inspect this' },
        { type: 'input_image', image_url: 'data:image/png;base64,aGVsbG8=' },
      ],
    });
    expect(request.input).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'function_call', call_id: 'call-1', name: 'lookup' }),
        expect.objectContaining({ type: 'function_call_output', call_id: 'call-1' }),
      ]),
    );
  });

  it('keeps ordinary message content compact', () => {
    expect(toResponsesInput([{ role: 'user', content: 'hello' }])).toEqual({
      input: [{ type: 'message', role: 'user', content: 'hello' }],
    });
  });

  it('maps complete Responses text, reasoning, tool calls and usage to Gemini', () => {
    const mapped = mapResponsesToGemini(
      {
        status: 'completed',
        output: [
          { type: 'reasoning', summary: [{ type: 'summary_text', text: 'Checked context' }] },
          { type: 'message', content: [{ type: 'output_text', text: 'Done' }] },
          { type: 'function_call', call_id: 'call-2', name: 'lookup', arguments: '{"key":"b"}' },
        ],
        usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 },
      },
      'responses-complete',
    );
    expect(mapped.usageMetadata).toEqual({ promptTokenCount: 10, candidatesTokenCount: 4, totalTokenCount: 14 });
    expect(mapped.candidates[0].content.parts).toEqual(
      expect.arrayContaining([
        { text: 'Checked context', thought: true },
        { text: 'Done' },
        { functionCall: { id: 'call-2', name: 'lookup', args: { key: 'b' } } },
      ]),
    );
  });

  it('streams text and flushes complete function calls on response completion', () => {
    expect(
      mapResponsesChunkToGemini(
        { type: 'response.output_text.delta', delta: 'Hello' },
        'responses-stream',
        'responses-stream',
      ),
    ).toMatchObject({ content: { parts: [{ text: 'Hello' }] } });
    expect(
      mapResponsesChunkToGemini(
        {
          type: 'response.output_item.done',
          output_index: 1,
          item: { type: 'function_call', call_id: 'call-3', name: 'lookup', arguments: '{"key":"c"}' },
        },
        'responses-stream',
        'responses-stream',
      ),
    ).toBeNull();
    expect(
      mapResponsesChunkToGemini(
        { type: 'response.completed', response: { status: 'completed' } },
        'responses-stream',
        'responses-stream',
      ),
    ).toMatchObject({
      finishReason: 'STOP',
      content: {
        parts: [expect.objectContaining({ functionCall: { id: 'call-3', name: 'lookup', args: { key: 'c' } } })],
      },
    });
  });
});

describe('Responses API storage', () => {
  it('asks the provider not to store responses unless extraBody says otherwise', () => {
    const body = { contents: [{ role: 'user', parts: [{ text: 'Hi' }] }] };
    expect(mapGeminiToResponses(body, 'gpt-test')).toMatchObject({ store: false });
    const model = { name: 'models/r', provider: 'custom', apiUrl: '', apiKey: '' } as never;
    const sent = applyRequestOptions(mapGeminiToResponses(body, 'gpt-test') as never, model, 'responses', true);
    expect(sent.store).toBe(false);
    const stored = applyRequestOptions(
      mapGeminiToResponses(body, 'gpt-test') as never,
      { ...(model as object), extraBody: { store: true } } as never,
      'responses',
      true,
    );
    expect(stored.store).toBe(true);
  });
});
