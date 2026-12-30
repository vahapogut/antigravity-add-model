import { afterEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';

const network = vi.hoisted(() => ({ target: '', requests: [] as { url: string; headers: Record<string, string> }[] }));
vi.mock('https', async () => {
  const real = await vi.importActual<typeof import('node:https')>('node:https');
  const local = await import('node:http');
  return {
    ...real,
    request: (url: URL, options: Record<string, unknown>, callback: (res: http.IncomingMessage) => void) => {
      if (!network.target) throw new Error('No isolated fixture server');
      network.requests.push({ url: url.toString(), headers: options.headers as Record<string, string> });
      return local.request(network.target, options, callback);
    },
  };
});
import { runCustomModelRequest, stopCustomRequests } from '../proxy/customRequest';
import { configureChatGPTPlan } from '../chatgptPlan';
import { runGenerationProbe } from '../generationProbe';
import { CHATGPT_RESPONSES, CHATGPT_PLAN_SCOPE } from '../chatgptOAuth';
import { accountId, clientId, codec } from './helpers/chatgpt-fixture';

class Sink extends Writable {
  statusCode = 200;
  headersSent = false;
  chunks: string[] = [];
  writeHead(status: number) {
    this.statusCode = status;
    this.headersSent = true;
    return this;
  }
  _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void) {
    this.chunks.push(chunk.toString());
    done();
  }
  text() {
    return this.chunks.join('');
  }
}
const directories: string[] = [];
const servers: http.Server[] = [];
afterEach(async () => {
  stopCustomRequests();
  network.requests.length = 0;
  network.target = '';
  for (const server of servers.splice(0))
    await new Promise<void>((done) => {
      server.close(() => done());
      server.closeAllConnections();
    });
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});
interface FixtureBody {
  tools: { type: string; tools?: Record<string, unknown>[] }[];
  input: Record<string, unknown>[];
  [key: string]: unknown;
}
async function fixture(reply: (body: FixtureBody, res: http.ServerResponse) => void) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatgpt-transport-'));
  directories.push(directory);
  fs.writeFileSync(
    path.join(directory, 'chatgpt_accounts.json'),
    JSON.stringify({
      version: 1,
      hostId: `urn:uuid:${accountId}`,
      accounts: [
        {
          id: accountId,
          clientId,
          subject: 'fixture',
          label: 'Fixture',
          planUsage: true,
          encryptedTokens: codec.encryptString(
            JSON.stringify({
              accessToken: 'fixture-access',
              refreshToken: 'fixture-refresh',
              idToken: 'unused-fixture',
              expiresAt: Date.now() + 3600_000,
              scopes: [CHATGPT_PLAN_SCOPE],
            }),
          ),
        },
      ],
    }),
  );
  const service = configureChatGPTPlan(directory, codec);
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const part of req) chunks.push(Buffer.from(part));
    reply(JSON.parse(Buffer.concat(chunks).toString()), res);
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  network.target = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const model = {
    name: 'models/chatgpt/fixture',
    provider: 'chatgpt-plan',
    apiFormat: 'responses' as const,
    apiUrl: CHATGPT_RESPONSES,
    chatgptAccountId: accountId,
    apiKey: 'none',
    externalModelName: 'gpt-fixture',
    contextWindow: 32768,
    maxOutputTokens: 4096,
    maxRetries: 2,
    circuitBreaker: { enabled: false },
  };
  return { model, service };
}
function stream(res: http.ServerResponse, events: unknown[]) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'x-request-id': 'req_fixture' });
  for (const event of events) res.write(`data: ${JSON.stringify(event)}\n\n`);
  res.end();
}
const completed = {
  type: 'response.completed',
  response: { output: [], usage: { input_tokens: 10, output_tokens: 1 } },
};
const request = {
  conversationId: 'fixture-conversation',
  systemInstruction: { parts: [{ text: 'Native agent instructions.' }] },
  contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }],
  generationConfig: { maxOutputTokens: 4096, temperature: 0.5 },
};

describe('ChatGPT plan production transport against isolated HTTP fixtures', () => {
  it('validates real SSE events even when an intermediary replaces their MIME header', async () => {
    const { model } = await fixture((_body, res) => {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      for (const event of [{ type: 'response.output_text.delta', delta: 'OK' }, completed])
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      res.end();
    });
    expect(await runGenerationProbe(model)).toMatchObject({ success: true });
  });
  it('does not accept a JSON success response in place of completed SSE inference', async () => {
    const { model } = await fixture((_body, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ output_text: 'OK', status: 'completed' }));
    });
    expect(await runGenerationProbe(model)).toMatchObject({ success: false, status: 502 });
  });
  it('shows the redacted plan failure in its explicit generation test without exposing provider bodies', async () => {
    const { model } = await fixture((_body, res) =>
      stream(res, [{ type: 'response.incomplete', response: { error: { message: 'private-provider-detail' } } }]),
    );
    const result = await runGenerationProbe(model);
    expect(result).toMatchObject({ success: false, status: 502 });
    expect(result.error).toContain('incomplete');
    expect(result.error).not.toContain('private-provider-detail');
  });
  it('never falls through to API-key billing on a pre-output temporary failure', async () => {
    const { model } = await fixture((_body, res) => {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'subscription_sharing_usage_unavailable' } }));
    });
    const paid = { ...model, name: 'models/paid', provider: 'openai', apiKey: 'paid-key' };
    const primary = { ...model, maxRetries: 0, fallbackModels: [paid.name] };
    const sink = new Sink();
    await runCustomModelRequest(sink as never, primary, request, true, [primary, paid]);
    expect(sink.statusCode).toBe(503);
    expect(network.requests).toHaveLength(1);
    expect(network.requests[0].headers.Authorization).toBe('Bearer fixture-access');
  });
  it.each([true, false])(
    'requires SSE upstream and completes native output correctly (stream=%s)',
    async (isStream) => {
      const { model } = await fixture((body, res) => {
        expect(body.store).toBe(false);
        expect(body.stream).toBe(true);
        expect(body.max_output_tokens).toBeUndefined();
        expect(body.temperature).toBeUndefined();
        expect(body.instructions).toContain('Native agent instructions.');
        stream(res, [{ type: 'response.output_text.delta', delta: 'OK' }, completed]);
      });
      const sink = new Sink();
      await runCustomModelRequest(sink as never, model, request, isStream, [model]);
      expect(sink.statusCode).toBe(200);
      expect(sink.text()).toContain('OK');
      expect(network.requests).toHaveLength(1);
      expect(network.requests[0].url).toBe(CHATGPT_RESPONSES);
      expect(network.requests[0].headers.Authorization).toBe('Bearer fixture-access');
      expect(network.requests[0].headers.Accept).toBe('text/event-stream');
      if (!isStream) expect(JSON.parse(sink.text()).response.candidates[0].content.parts).toEqual([{ text: 'OK' }]);
    },
  );
  it('does not repeat a partial response or fall through to API-key billing after a quota error', async () => {
    const { model, service } = await fixture((_body, res) =>
      stream(res, [
        { type: 'response.output_text.delta', delta: 'partial' },
        { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } },
      ]),
    );
    const paid = {
      ...model,
      name: 'models/paid',
      provider: 'openai',
      apiFormat: 'openai' as const,
      apiKey: 'paid-key',
    };
    const primary = { ...model, fallbackModels: [paid.name] };
    const sink = new Sink();
    await runCustomModelRequest(sink as never, primary, request, true, [primary, paid]);
    expect(sink.text()).toContain('partial');
    expect(sink.text()).toContain('subscription_sharing_usage_limit_exceeded');
    expect(sink.text()).toContain('req_fixture');
    expect(network.requests).toHaveLength(1);
    expect(service.list()[0].usageBlocked).toBe(true);
    const second = new Sink();
    await runCustomModelRequest(second as never, primary, request, true, [primary, paid]);
    expect(second.statusCode).toBe(429);
    expect(network.requests).toHaveLength(1);
    await service.resumeUsage(accountId);
    expect(service.list()[0].usageBlocked).toBe(false);
  });
  it('rejects a truncated stream instead of reporting completion', async () => {
    const { model } = await fixture((_body, res) =>
      stream(res, [{ type: 'response.output_text.delta', delta: 'partial' }]),
    );
    const sink = new Sink();
    await runCustomModelRequest(sink as never, model, request, true, [model]);
    expect(sink.text()).toContain('before completion');
    expect(network.requests).toHaveLength(1);
  });
  it('round-trips one function call/result without executing or duplicating the tool', async () => {
    const bodies: FixtureBody[] = [];
    const { model } = await fixture((body, res) => {
      bodies.push(body);
      expect(body.tools[0].type).toBe('namespace');
      stream(
        res,
        bodies.length === 1
          ? [
              {
                type: 'response.output_item.done',
                output_index: 0,
                item: {
                  type: 'function_call',
                  name: 'fixture_echo',
                  call_id: 'call_fixture',
                  arguments: '{"text":"test"}',
                },
              },
              completed,
            ]
          : [{ type: 'response.output_text.delta', delta: 'verified' }, completed],
      );
    });
    const tools = [
      {
        functionDeclarations: [
          {
            name: 'fixture_echo',
            description: 'Fixture',
            parameters: { type: 'object', properties: { text: { type: 'string' } } },
          },
        ],
      },
    ];
    const first = new Sink();
    await runCustomModelRequest(first as never, model, { ...request, tools }, false, [model]);
    expect(first.statusCode, first.text()).toBe(200);
    const call = JSON.parse(first.text()).response.candidates[0].content.parts.find(
      (part: { functionCall?: { name: string; id: string } }) => part.functionCall,
    );
    expect(call.functionCall.name).toBe('fixture_echo');
    const second = new Sink();
    await runCustomModelRequest(
      second as never,
      model,
      {
        ...request,
        tools,
        contents: [
          ...request.contents,
          { role: 'model', parts: [call] },
          {
            role: 'user',
            parts: [
              {
                functionResponse: {
                  name: call.functionCall.name,
                  id: call.functionCall.id,
                  response: { text: 'fixture-result' },
                },
              },
            ],
          },
        ],
      } as never,
      false,
      [model],
    );
    expect(second.text()).toContain('verified');
    expect(network.requests).toHaveLength(2);
    const emittedCall = bodies[1].input.find((item) => item.type === 'function_call');
    const emittedResult = bodies[1].input.find((item) => item.type === 'function_call_output');
    expect(emittedCall.namespace).toBe('antigravity');
    expect(emittedResult.call_id).toBe(emittedCall.call_id);
  });
});
