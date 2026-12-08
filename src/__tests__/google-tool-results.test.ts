import { describe, expect, it } from 'vitest';
import { translateRequest } from '../proxy/registry';

describe('Google-format tool continuations', () => {
  it('normalizes repeated Cloud Code tool results without changing call IDs, signatures or input history', () => {
    const contents = [
      { role: 'user', parts: [{ text: 'Create a file, then read it.' }] },
      { role: 'model', parts: [{ functionCall: { id: 'write-1', name: 'write_file', args: { Path: 'probe.txt', Content: 'greet' } }, thoughtSignature: 'write-signature' }] },
      { role: 'model', parts: [{ functionResponse: { id: 'write-1', name: 'write_file', response: { output: 'Created file.' } } }] },
      { role: 'model', parts: [{ functionCall: { id: 'read-1', name: 'read_file', args: { Path: 'probe.txt' } }, thoughtSignature: 'read-signature' }] },
      { role: 'model', parts: [{ functionResponse: { id: 'read-1', name: 'read_file', response: { output: 'greet' } } }] },
    ];
    const input = { model: 'internal', contents };
    const snapshot = structuredClone(input);
    const result = translateRequest('openai', input, 'external', 'google') as typeof input;
    expect(result.contents.map(c => c.role)).toEqual(['user', 'model', 'user', 'model', 'user']);
    result.contents.forEach((content, i) => expect(content.parts).toEqual(contents[i].parts));
    expect(input).toEqual(snapshot);
    expect(result).not.toHaveProperty('model');
  });

  it('keeps ordinary and mixed model turns and already correct user results intact', () => {
    const response = { functionResponse: { name: 'read_file', response: { error: 'Missing file' } } };
    const contents = [
      { role: 'model', parts: [{ text: 'Thinking', thoughtSignature: 'signature' }] },
      { role: 'model', parts: [{ text: 'Mixed content' }, response] },
      { role: 'user', parts: [response] },
      { role: 'model', parts: [] },
      { role: 'model' },
    ];
    const result = translateRequest('custom', { contents }, 'external', 'google') as { contents: typeof contents };
    expect(result.contents).toEqual(contents);
  });
});
