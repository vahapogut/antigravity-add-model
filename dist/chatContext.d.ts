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
/** Never let an earlier prefix match shadow an exact model or effort variant. */
export declare function findContextModel(name: string | undefined, models: ContextModel[]): ContextModel | undefined;
/** A title is usable only when it identifies one conversation, including archived rows. */
export declare function findConversationIdByTitle(title: unknown, dataDirectory: string): string | undefined;
export declare function getChatContextUsage(conversationId: unknown, dataDirectory: string): Promise<ChatContextUsage>;
/** Exact catalog identifiers only; conflicting provider limits remain unknown. */
export declare function discoverContextLimit(modelName: string, provider?: string): Promise<number | undefined>;
export declare function getContextInformation(payload: unknown, dataDirectory: string, models: ContextModel[]): Promise<ChatContextUsage>;
//# sourceMappingURL=chatContext.d.ts.map