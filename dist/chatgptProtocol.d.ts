/** Subscription-only Responses constraints. Generic API-key providers keep their existing behavior. */
import { ChatGPTError } from './chatgptOAuth';
/** Bounded opaque reasoning replay; isolated by a structured native conversation ID and account/model. */
export declare class ChatGPTReasoningReplay {
    private entries;
    private signature;
    clear(): void;
    remember(scope: string | undefined, output: Record<string, unknown>[], now?: number): void;
    restore(scope: string | undefined, input: Record<string, unknown>[], now?: number): Record<string, unknown>[];
}
export declare const chatgptReasoningReplay: ChatGPTReasoningReplay;
interface PlanPayload extends Record<string, unknown> {
    input: Record<string, unknown>[];
    tools?: {
        type: 'namespace';
        name: string;
        description: string;
        tools: Record<string, unknown>[];
    }[];
}
export declare function chatgptPlanPayload(payload: Record<string, unknown>, scope?: string): PlanPayload;
export declare function assertChatGPTPlanModel(model: {
    apiUrl: string;
    apiFormat?: string;
    chatgptAccountId?: string;
    apiKey?: string;
    customHeaders?: unknown;
    allowUnauthorized?: boolean;
    extraBody?: unknown;
}): void;
export declare function chatgptPlanFailure(status: number, body: unknown, requestId?: unknown): ChatGPTError;
export {};
//# sourceMappingURL=chatgptProtocol.d.ts.map