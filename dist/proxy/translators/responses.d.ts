/** OpenAI Responses API translator, including Responses-only coding gateways. */
import { type GeminiCandidate, type GeminiGenerateContentResponse, type GeminiRequestBody, type OpenAIMessage } from './openai';
import type { ToolSchemas } from './utils';
interface ResponsesInputItem {
    type: string;
    role?: string;
    content?: unknown;
    call_id?: string;
    name?: string;
    arguments?: string;
    output?: string;
}
export interface ResponsesRequestBody {
    model: string;
    input: ResponsesInputItem[];
    instructions?: string;
    max_output_tokens?: number;
    tools?: Record<string, unknown>[];
    stream?: boolean;
    store?: boolean;
    reasoning?: {
        effort?: string;
        [key: string]: unknown;
    };
}
/** Convert Chat Completions messages into stateless Responses input items. */
export declare function toResponsesInput(messages: OpenAIMessage[]): {
    input: ResponsesInputItem[];
    instructions?: string;
};
export declare function mapGeminiToResponses(geminiBody: GeminiRequestBody, modelName: string, stateKey?: string): ResponsesRequestBody;
export declare function mapResponsesToGemini(response: unknown, stateKey: string, toolSchemas?: ToolSchemas): GeminiGenerateContentResponse;
/** Map one Responses SSE event through the existing, battle-tested OpenAI stream state. */
export declare function mapResponsesChunkToGemini(event: any, stateKey: string, streamKey?: string, toolSchemas?: ToolSchemas): GeminiCandidate | null;
export {};
//# sourceMappingURL=responses.d.ts.map