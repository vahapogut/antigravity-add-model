/** Read-only context information. Native transcripts omit system prompts and usage metadata. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline';

export interface ContextModel {
  name?: string;
  displayName?: string;
  externalModelName?: string;
  provider?: string;
  contextWindow?: number;
}
export interface ChatContextRequest {
  conversationId?: string;
  title?: string;
  modelName?: string;
  discoverLimit?: boolean;
}
export interface ChatContextUsage {
  conversationId: string;
  /** `measured` comes from the native conversation SQLite; `estimated` is the transcript fallback. */
  source: 'measured' | 'estimated' | 'unavailable';
  /** Real prompt + cached tokens when measured; visible transcript only when estimated. */
  currentTokens?: number;
  maxTokens?: number;
  limitSource?: 'configured' | 'public-catalog';
  promptTokens?: number;
  cachedTokens?: number;
  outputTokens?: number;
  thinkingTokens?: number;
  measuredAt?: number;
}
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;
const transcriptCache = new Map<string, { stamp: string; result: ChatContextUsage }>();
const pendingTranscripts = new Map<string, Promise<ChatContextUsage>>();

// ─── Native token metadata (same layout the tokens HUD reads) ───────────────
// conversations/<id>.db → gen_metadata.data → field 1 → field 17 → varints:
// 2 prompt, 3 output, 5 cached, 9 thinking, 10 text. Context = prompt + cached.
type ProtoField = { tag: number; wire: number; value?: number | Uint8Array };

function decodeVarint(data: Uint8Array, offset: number): [number, number] | undefined {
  let result = 0;
  let shift = 0;
  for (let i = 0; i < 10 && offset < data.length; i++) {
    const byte = data[offset++];
    result += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return [result, offset];
    shift += 7;
  }
  return undefined;
}

function parseProto(data: Uint8Array, start = 0, end = data.length): ProtoField[] {
  const fields: ProtoField[] = [];
  let offset = start;
  while (offset < end) {
    const header = decodeVarint(data, offset);
    if (!header) break;
    const tag = header[0];
    offset = header[1];
    const field = tag >>> 3;
    const wire = tag & 7;
    if (!field) break;
    if (wire === 0) {
      const value = decodeVarint(data, offset);
      if (!value) break;
      fields.push({ tag: field, wire, value: value[0] });
      offset = value[1];
    } else if (wire === 2) {
      const length = decodeVarint(data, offset);
      if (!length) break;
      const size = length[0];
      offset = length[1];
      if (offset + size > end) break;
      fields.push({ tag: field, wire, value: data.subarray(offset, offset + size) });
      offset += size;
    } else if (wire === 1) {
      if (offset + 8 > end) break;
      offset += 8;
    } else if (wire === 5) {
      if (offset + 4 > end) break;
      offset += 4;
    } else {
      break;
    }
  }
  return fields;
}

interface MeasuredTokens {
  promptTokens: number;
  cachedTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  contextSize: number;
}

function readTokenRecord(data: Uint8Array): MeasuredTokens | undefined {
  let found: MeasuredTokens | undefined;
  for (const outer of parseProto(data)) {
    if (outer.tag !== 1 || !(outer.value instanceof Uint8Array)) continue;
    for (const inner of parseProto(outer.value)) {
      if (inner.tag !== 17 || !(inner.value instanceof Uint8Array)) continue;
      for (const entry of parseProto(inner.value)) {
        if (entry.wire !== 2 || !(entry.value instanceof Uint8Array)) continue;
        const values = new Map<number, number>();
        for (const field of parseProto(entry.value)) {
          if (field.wire === 0 && typeof field.value === 'number') values.set(field.tag, field.value);
        }
        const promptTokens = values.get(2) || 0;
        const outputTokens = values.get(3) || 0;
        const cachedTokens = values.get(5) || 0;
        if (promptTokens || cachedTokens || outputTokens) {
          found = {
            promptTokens,
            cachedTokens,
            outputTokens,
            thinkingTokens: values.get(9) || 0,
            contextSize: promptTokens + cachedTokens,
          };
        }
      }
    }
  }
  return found;
}

/** Read-only; never creates or migrates the native conversation database. */
function readMeasuredTokens(id: string, dataDirectory: string): (MeasuredTokens & { measuredAt: number }) | undefined {
  const filename = path.join(dataDirectory, 'conversations', `${id}.db`);
  let measuredAt: number;
  try {
    const stat = fs.statSync(filename);
    if (!stat.isFile() || stat.size === 0) return undefined;
    measuredAt = stat.mtimeMs;
  } catch {
    return undefined;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(filename, { readOnly: true });
    try {
      // Fetch one row at a time: the newest row can be hundreds of KiB.
      const statement = db.prepare('SELECT data FROM gen_metadata ORDER BY idx DESC LIMIT 1 OFFSET ?');
      for (let offset = 0; offset < 100; offset++) {
        const row = statement.get(offset) as { data?: unknown } | undefined;
        if (!row) break;
        if (!(row.data instanceof Uint8Array)) continue;
        const record = readTokenRecord(row.data);
        if (record) return { ...record, measuredAt };
      }
      return undefined;
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}

const validLimit = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const label = (value?: string) =>
  typeof value === 'string' ? value.trim().replace(/[▾▲▼◂▸◀▶]/g, '').replace(/\s+/g, ' ').trim().toLowerCase() : '';
const modelKey = (value?: string) => label(value).replace(/^models\//, '').replace(/[^a-z0-9]/g, '');

/** Never let an earlier prefix match shadow an exact model or effort variant. */
export function findContextModel(name: string | undefined, models: ContextModel[]): ContextModel | undefined {
  const nameLabel = label(name);
  if (!nameLabel) return undefined;
  for (const field of ['displayName', 'name', 'externalModelName'] as const) {
    const matches = models.filter((model) => label(model[field]) === nameLabel);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return undefined;
  }
  const key = modelKey(name);
  const matches = models.filter((model) =>
    [model.displayName, model.name, model.externalModelName].some((value) => value && modelKey(value) === key));
  return matches.length === 1 ? matches[0] : undefined;
}

/** A title is usable only when it identifies one conversation, including archived rows. */
export function findConversationIdByTitle(title: unknown, dataDirectory: string): string | undefined {
  if (typeof title !== 'string' || !title.trim() || title.length > 512) return undefined;
  const filename = path.join(dataDirectory, 'conversation_summaries.db');
  if (!fs.existsSync(filename)) return undefined;
  try {
    // Electron versions without node:sqlite simply leave identity unavailable.
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(filename, { readOnly: true });
    try {
      const rows = db.prepare('SELECT conversation_id FROM conversation_summaries WHERE title = ? LIMIT 2')
        .all(title.trim()) as { conversation_id: string }[];
      return rows.length === 1 && UUID.test(rows[0].conversation_id) ? rows[0].conversation_id : undefined;
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}

export async function getChatContextUsage(
  conversationId: unknown,
  dataDirectory: string,
): Promise<ChatContextUsage> {
  const id = typeof conversationId === 'string' && UUID.test(conversationId) ? conversationId : '';
  const unavailable: ChatContextUsage = { conversationId: id, source: 'unavailable' };
  if (!id) return unavailable;
  const measured = readMeasuredTokens(id, dataDirectory);
  if (measured) {
    return {
      conversationId: id,
      source: 'measured',
      currentTokens: measured.contextSize,
      promptTokens: measured.promptTokens,
      cachedTokens: measured.cachedTokens,
      outputTokens: measured.outputTokens,
      thinkingTokens: measured.thinkingTokens,
      measuredAt: measured.measuredAt,
    };
  }
  const filename = path.join(dataDirectory, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
  try {
    const stat = await fs.promises.stat(filename);
    // Do not show a truncated tail as the whole context. Large/unsupported files are explicitly unavailable.
    if (!stat.isFile() || stat.size > MAX_TRANSCRIPT_BYTES) return unavailable;
    const stamp = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
    const cached = transcriptCache.get(filename);
    if (cached?.stamp === stamp) return { ...cached.result };
    const pending = pendingTranscripts.get(filename);
    if (pending) return { ...await pending };
    const read = async (): Promise<ChatContextUsage> => {
      let characters = 0;
      let entries = 0;
      let malformed = false;
      const input = fs.createReadStream(filename, { encoding: 'utf8' });
      const lines = readline.createInterface({ input, crlfDelay: Infinity });
      try {
        for await (const line of lines) {
          if (!line.trim()) continue;
          try {
            const entry = JSON.parse(line);
            if (!entry || typeof entry !== 'object' || typeof entry.type !== 'string' ||
                typeof entry.source !== 'string') {
              malformed = true;
              continue;
            }
            // The native structured CHECKPOINT starts a new visible context.
            // Quoted "resuming" text in user messages is never a checkpoint.
            if (entry.type === 'CHECKPOINT' && entry.source === 'SYSTEM') characters = 0;
            if (typeof entry.content === 'string') characters += entry.content.length;
            if (typeof entry.thinking === 'string') characters += entry.thinking.length;
            if (Array.isArray(entry.tool_calls)) characters += JSON.stringify(entry.tool_calls).length;
            entries++;
          } catch {
            malformed = true;
          }
        }
      } finally {
        lines.close();
        input.destroy();
      }
      const after = await fs.promises.stat(filename);
      // A concurrent append or partial JSON line must not cache a falsely small count.
      if (malformed || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || !entries) return unavailable;
      const result: ChatContextUsage = { conversationId: id, source: 'estimated', currentTokens: Math.ceil(characters / 4) };
      if (transcriptCache.size >= 100) transcriptCache.delete(transcriptCache.keys().next().value!);
      transcriptCache.set(filename, { stamp, result });
      return { ...result };
    };
    const promise = read();
    pendingTranscripts.set(filename, promise);
    try {
      return await promise;
    } finally {
      pendingTranscripts.delete(filename);
    }
  } catch {
    return unavailable;
  }
}

type Catalog = Record<string, { models?: Record<string, { name?: string; limit?: { context?: number } }> }>;
let catalog: Catalog | undefined;
let catalogExpires = 0;
let catalogPending: Promise<Catalog | undefined> | undefined;

async function publicCatalog(): Promise<Catalog | undefined> {
  if (Date.now() < catalogExpires) return catalog;
  if (catalogPending) return catalogPending;
  catalogPending = (async () => {
    catalogExpires = Date.now() + 60_000;
    try {
      // A fixed public catalog URL receives no conversation, model name or credentials.
      const response = await fetch('https://models.dev/api.json', { signal: AbortSignal.timeout(5000) });
      if (!response.ok || !response.body) return undefined;
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > 32 * 1024 * 1024) return undefined;
          chunks.push(chunk.value);
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
      catalog = parsed;
      catalogExpires = Date.now() + 300_000;
      return catalog;
    } catch {
      return undefined;
    }
  })();
  try {
    return await catalogPending;
  } finally {
    catalogPending = undefined;
  }
}

/** Exact catalog identifiers only; conflicting provider limits remain unknown. */
export async function discoverContextLimit(modelName: string, provider?: string): Promise<number | undefined> {
  const key = modelKey(modelName);
  if (!key) return undefined;
  const data = await publicCatalog();
  if (!data) return undefined;
  const preferred = provider && data[provider]?.models ? [[provider, data[provider]]] as const : Object.entries(data);
  const limits = new Set<number>();
  for (const [, entry] of preferred) {
    if (!entry || typeof entry !== 'object' || !entry.models || typeof entry.models !== 'object') continue;
    for (const [id, model] of Object.entries(entry.models)) {
      if (!model || typeof model !== 'object' || !validLimit(model.limit?.context)) continue;
      if (modelKey(id) === key || modelKey(model.name) === key) limits.add(model.limit!.context!);
    }
  }
  return limits.size === 1 ? [...limits][0] : undefined;
}

export async function getContextInformation(
  payload: unknown,
  dataDirectory: string,
  models: ContextModel[],
): Promise<ChatContextUsage> {
  const request: ChatContextRequest = payload && typeof payload === 'object' ? payload : {};
  const id = request.conversationId || findConversationIdByTitle(request.title, dataDirectory);
  const result = await getChatContextUsage(id, dataDirectory);
  const name = typeof request.modelName === 'string' && request.modelName.length <= 512 ? request.modelName : '';
  const configured = findContextModel(name, models);
  if (validLimit(configured?.contextWindow)) {
    result.maxTokens = configured.contextWindow;
    result.limitSource = 'configured';
  } else if (request.discoverLimit === true && name) {
    const limit = await discoverContextLimit(configured?.externalModelName || name, configured?.provider);
    if (limit) {
      result.maxTokens = limit;
      result.limitSource = 'public-catalog';
    }
  }
  return result;
}
