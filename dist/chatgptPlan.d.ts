import { type SecretCodec } from './modelStore';
import { type Fetcher } from './chatgptOAuth';
export interface ChatGPTModel {
    id: string;
    displayName: string;
    contextWindow?: number;
    supportsVision?: boolean;
}
export declare class ChatGPTPlan {
    readonly directory: string;
    private codec;
    private fetcher;
    private now;
    readonly filename: string;
    private loginController?;
    private signOutListeners;
    private signingOut;
    private catalogs;
    constructor(directory: string, codec: SecretCodec, fetcher?: Fetcher, now?: () => number);
    private read;
    /** One exclusive owner across UI/service processes; never steal an existing refresh lock. */
    private locked;
    private decode;
    list(): {
        id: string;
        label: string;
        email: string;
        planUsage: boolean;
        connected: boolean;
        needsWelcome: boolean;
        usageBlocked: boolean;
    }[];
    acknowledgeWelcome(id: string): Promise<void>;
    cancelLogin(): {
        success: boolean;
    };
    pauseUsage(id: string): Promise<void>;
    resumeUsage(id: string): Promise<{
        success: boolean;
    }>;
    onSignOut(id: string, cancel: () => void): () => void;
    login(options: {
        accountId?: string;
        label?: string;
        enablePlan?: boolean;
    }, openBrowser: (url: string) => Promise<unknown>): Promise<{
        success: boolean;
        accountId: string;
        planUsage: boolean;
        needsWelcome: boolean;
    }>;
    token(id: string, signal?: AbortSignal): Promise<string>;
    disconnect(id: string): Promise<{
        success: boolean;
        revoked: boolean;
        message: string;
    }>;
    models(id: string, signal?: AbortSignal, refresh?: boolean): Promise<ChatGPTModel[]>;
}
export declare function configureChatGPTPlan(directory: string, codec: SecretCodec): ChatGPTPlan;
export declare function getChatGPTPlan(): ChatGPTPlan;
//# sourceMappingURL=chatgptPlan.d.ts.map