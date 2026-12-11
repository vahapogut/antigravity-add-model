import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import { randomUUID } from 'node:crypto';
import type { CustomModel } from '../proxy';
import { trimContext, type GeminiBody } from '../proxy/requestOptions';
import { runCustomModelRequest, stopCustomRequests } from '../proxy/customRequest';
import { stopCleanupInterval } from '../proxy/shared';

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

function model(fields: Partial<CustomModel> = {}): CustomModel {
  return {
    name: `models/${randomUUID()}`,
    displayName: 'local',
    description: '',
    provider: 'openai',
    apiKey: 'test-only-key',
    apiUrl: 'https://example.invalid/v1',
    externalModelName: 'local-model',
    contextWindow: 180_000,
    maxRetries: 0,
    ...fields,
  };
}

/**
 * A subagent routed from a built-in Gemini parent is built by Antigravity for
 * the parent's model, so it carries Gemini's output limit, not the custom one.
 */
function childRequest(maxOutputTokens: number, promptChars: number): GeminiBody {
  return {
    systemInstruction: { role: 'user', parts: [{ text: 'IDE_RULES' }] },
    contents: [{ role: 'user', parts: [{ text: 'x'.repeat(promptChars) }] }],
    generationConfig: { maxOutputTokens },
  };
}

const servers: http.Server[] = [];
afterEach(async () => {
  stopCustomRequests();
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
});
afterAll(stopCleanupInterval);
async function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function send(config: CustomModel, body: GeminiBody) {
  const captured: Record<string, unknown>[] = [];
  const upstream = await serve(async (req, res) => {
    captured.push(await readBody(req));
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: 'done' }, finish_reason: 'stop' }] }));
  });
  config.apiUrl = upstream;
  const proxy = await serve((_req, res) => {
    void runCustomModelRequest(res, config, body, false, [config], false);
  });
  const response = await fetch(proxy);
  return { status: response.status, text: await response.text(), captured };
}
const outputLimit = (payload: Record<string, unknown>) => payload.max_completion_tokens ?? payload.max_tokens;

describe('output reservation for custom models (issue #98)', () => {
  it('caps an output limit the IDE set for a native parent at the custom model’s advertised limit', async () => {
    // About 130k estimated tokens: fits 180k minus the advertised 32,768 output
    // tokens, but not 180k minus the Gemini parent's 65,536.
    const result = await send(model(), childRequest(65_536, 390_000));
    expect(result.text).not.toContain('exceed the configured contextWindow');
    expect(result.status).toBe(200);
    expect(outputLimit(result.captured[0])).toBe(32_768);
  });

  it('keeps a smaller output limit from the IDE', async () => {
    const result = await send(model(), childRequest(2_048, 10));
    expect(result.status).toBe(200);
    expect(outputLimit(result.captured[0])).toBe(2_048);
  });

  it('reports the estimate and the budget when the latest turn still does not fit', () => {
    expect(() => trimContext(childRequest(0, 30_000), 10_000, 2_000)).toThrow(
      /exceed the configured contextWindow \(about 100\d\d tokens; 8000 left after reserving 2000 of 10000 for output\)/,
    );
  });

  it('keeps the configured maxOutputTokens ahead of the IDE value', async () => {
    const result = await send(model({ maxOutputTokens: 8_000 }), childRequest(65_536, 10));
    expect(result.status).toBe(200);
    expect(outputLimit(result.captured[0])).toBe(8_000);
  });
});
