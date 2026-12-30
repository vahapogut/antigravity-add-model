/** Subscription-only Responses constraints. Generic API-key providers keep their existing behavior. */
import { CHATGPT_RESPONSES, CHATGPT_USAGE, ChatGPTError } from './chatgptOAuth';
import { createHash } from 'node:crypto';

/** Bounded opaque reasoning replay; isolated by a structured native conversation ID and account/model. */
export class ChatGPTReasoningReplay {
  private entries = new Map<string, { expiresAt: number; signature: string; items: Record<string, unknown>[] }>();
  private signature(item: Record<string, unknown>) {
    return createHash('sha256')
      .update(JSON.stringify([item.name, item.arguments]))
      .digest('hex');
  }
  clear() {
    this.entries.clear();
  }
  remember(scope: string | undefined, output: Record<string, unknown>[], now = Date.now()) {
    if (!scope || !Array.isArray(output)) return;
    const items = output
      .filter(
        (item) =>
          item.type === 'reasoning' && typeof item.id === 'string' && typeof item.encrypted_content === 'string',
      )
      .map((item) => ({
        type: 'reasoning',
        id: item.id,
        encrypted_content: item.encrypted_content,
        summary: Array.isArray(item.summary) ? item.summary : [],
      }));
    if (!items.length || JSON.stringify(items).length > 256 * 1024) return;
    for (const [key, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(key);
    for (const call of output.filter((item) => item.type === 'function_call' && typeof item.call_id === 'string')) {
      this.entries.set(JSON.stringify([scope, call.call_id]), {
        expiresAt: now + 15 * 60_000,
        signature: this.signature(call),
        items,
      });
      while (this.entries.size > 128) this.entries.delete(this.entries.keys().next().value!);
    }
  }
  restore(scope: string | undefined, input: Record<string, unknown>[], now = Date.now()) {
    if (!scope) return input;
    const emitted = new Set(input.filter((item) => item.type === 'reasoning').map((item) => item.id));
    return input.flatMap((item) => {
      if (item.type !== 'function_call') return [item];
      const entry = this.entries.get(JSON.stringify([scope, item.call_id]));
      if (!entry || entry.expiresAt <= now || entry.signature !== this.signature(item)) return [item];
      const items = entry.items.filter((value: { id: unknown }) => {
        if (emitted.has(value.id)) return false;
        emitted.add(value.id);
        return true;
      });
      return [...items, item];
    });
  }
}
export const chatgptReasoningReplay = new ChatGPTReasoningReplay();

interface PlanPayload extends Record<string, unknown> {
  input: Record<string, unknown>[];
  tools?: { type: 'namespace'; name: string; description: string; tools: Record<string, unknown>[] }[];
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
export function chatgptPlanPayload(payload: Record<string, unknown>, scope?: string): PlanPayload {
  const allowed = ['model', 'input', 'instructions', 'reasoning', 'text', 'parallel_tool_calls'];
  if (!Array.isArray(payload.input) || !payload.input.every(record))
    throw new ChatGPTError('ChatGPT plan input must contain the complete message history.', 400);
  const result: PlanPayload = {
    input: payload.input,
    store: false,
    stream: true,
    include: ['reasoning.encrypted_content'],
  };
  for (const key of allowed) if (payload[key] !== undefined) result[key] = payload[key];
  result.input = chatgptReasoningReplay.restore(scope, result.input);
  if (Array.isArray(payload.tools) && payload.tools.length) {
    if (!payload.tools.every((tool) => record(tool) && tool.type === 'function'))
      throw new ChatGPTError("ChatGPT plan models support only the addon's local function tools.", 400);
    result.tools = [
      {
        type: 'namespace',
        name: 'antigravity',
        description: 'Tools executed by the Antigravity client.',
        tools: payload.tools as Record<string, unknown>[],
      },
    ];
    result.input = result.input.map((item) =>
      item.type === 'function_call' ? { ...item, namespace: 'antigravity' } : item,
    );
  }
  return result;
}
export function assertChatGPTPlanModel(model: {
  apiUrl: string;
  apiFormat?: string;
  chatgptAccountId?: string;
  apiKey?: string;
  customHeaders?: unknown;
  allowUnauthorized?: boolean;
  extraBody?: unknown;
}) {
  if (
    model.apiUrl !== CHATGPT_RESPONSES ||
    (model.apiFormat && model.apiFormat !== 'responses') ||
    !/^[a-f\d-]{36}$/.test(model.chatgptAccountId || '') ||
    (model.apiKey && model.apiKey !== 'none') ||
    (model.customHeaders && Object.keys(model.customHeaders).length) ||
    model.allowUnauthorized ||
    (model.extraBody && Object.keys(model.extraBody).length)
  )
    throw new ChatGPTError(
      'ChatGPT plan models require a saved account and the fixed public Responses endpoint, without API keys, custom headers or additional request fields.',
      400,
    );
}
export function chatgptPlanFailure(status: number, body: unknown, requestId?: unknown): ChatGPTError {
  const candidate = body as { error?: { code?: unknown }; code?: unknown };
  const rawCode = candidate?.error?.code ?? candidate?.code;
  const code = typeof rawCode === 'string' && /^[a-z_]{1,100}$/.test(rawCode) ? rawCode : 'chatgpt_request_failed';
  const id = typeof requestId === 'string' && /^[\w-]{1,200}$/.test(requestId) ? requestId : undefined;
  if (['subscription_sharing_usage_unavailable', 'subscription_sharing_user_unavailable'].includes(code)) status = 503;
  if (
    [
      'subscription_sharing_user_not_eligible',
      'subscription_sharing_route_not_supported',
      'chatpass_v2_scope_not_authorized',
      'chatpass_v2_invalid_authorization_context',
    ].includes(code)
  )
    status = 403;
  if (code === 'subscription_sharing_unsupported_capability') status = 400;
  if (code === 'subscription_sharing_invalid_user') status = 401;
  if (code === 'subscription_sharing_usage_limit_exceeded' || status === 429)
    return new ChatGPTError(`ChatGPT plan usage limit reached. Manage usage: ${CHATGPT_USAGE}`, 429, code, id);
  if (status === 401)
    return new ChatGPTError(
      'ChatGPT authorization was rejected. Reconnect the selected account in addon settings.',
      status,
      code,
      id,
    );
  if (status === 403)
    return new ChatGPTError(
      'ChatGPT plan access is unavailable for this account, workspace, region or grant. Check addon sign-in and account policy.',
      status,
      code,
      id,
    );
  if (status === 400)
    return new ChatGPTError(
      'ChatGPT rejected an unsupported model, parameter or tool. Review this plan integration.',
      status,
      code,
      id,
    );
  return new ChatGPTError(
    `ChatGPT plan request failed (HTTP ${status}). Retry later; no alternate billing was selected.`,
    status,
    code,
    id,
  );
}
