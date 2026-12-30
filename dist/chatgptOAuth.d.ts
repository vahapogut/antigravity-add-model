import * as https from 'node:https';
export declare const CHATGPT_ISSUER = "https://auth.openai.com";
export declare const CHATGPT_RESOURCE = "https://api.openai.com/v1";
export declare const CHATGPT_RESPONSES = "https://api.openai.com/v1/responses";
export declare const CHATGPT_USAGE = "https://chatgpt.com/settings/usage";
export declare const CHATGPT_PLAN_SCOPE = "chatgpt.tokens.use.direct";
export type Fetcher = typeof fetch;
/** Trust the user's OS roots as well as Node's bundled roots; never disable chain/hostname verification. */
export declare function chatgptTLSOptions(): Pick<https.RequestOptions, 'ca'>;
/** Node fetch ignores OS trust on some Electron builds. Keep transport trust consistent with inference. */
export declare const fetchChatGPT: Fetcher;
export interface ChatGPTTokens {
    earliestRefreshAt?: number;
    accessToken: string;
    refreshToken: string;
    idToken: string;
    expiresAt: number;
    scopes: string[];
}
export interface ChatGPTRegistration {
    clientId: string;
    subject: string;
    email?: string;
    tokens?: ChatGPTTokens;
}
export declare class ChatGPTError extends Error {
    readonly status: number;
    readonly code: string;
    readonly requestId?: string;
    constructor(message: string, status?: number, code?: string, requestId?: string);
}
/** Error text deliberately excludes server bodies, URLs, and credentials. */
export declare function chatgptJSON(url: string, init?: RequestInit, fetcher?: Fetcher): Promise<Record<string, unknown>>;
export declare function parseChatGPTTokens(body: Record<string, unknown>, now: number, previous?: ChatGPTTokens): ChatGPTTokens;
/** Standard RS256 verification using Node's crypto library and the issuer's fixed JWKS endpoint. */
export declare function verifyChatGPTIdentity(jwt: string, clientId: string, nonce: string | undefined, jwks: {
    keys?: unknown[];
}, now?: number): {
    email?: string;
    subject: string;
};
export declare function validateChatGPTIdentity(tokens: ChatGPTTokens, clientId: string, nonce: string | undefined, fetcher: Fetcher, now: number): Promise<{
    email?: string;
    subject: string;
}>;
export declare function loginChatGPT(options: {
    hostId: string;
    registration?: ChatGPTRegistration;
    enablePlan?: boolean;
    signal?: AbortSignal;
}, openBrowser: (url: string) => Promise<unknown>, fetcher?: Fetcher, now?: () => number): Promise<ChatGPTRegistration>;
//# sourceMappingURL=chatgptOAuth.d.ts.map