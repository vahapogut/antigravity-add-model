# ChatGPT plan integration (preview)

This opt-in integration uses OpenAI's **Sign in with ChatGPT preview**, which may change or become unavailable. It does not add quota. Eligible requests count against the selected account's ChatGPT plan; Plus users share the five-hour usage limit across apps. API-key billing is separate, and this addon does not fall back to paid API access.

OpenAI's documentation describes open-source and locally hosted apps. It does not specifically address an addon running inside another company's product. Users must judge that risk themselves, as with this addon's Google account pool.

## Account foundation (part 1)

This change provides account registration, sign-in and storage as a service. It does **not** expose a settings screen, discover models or enable inference yet. Catalog/Responses transport and settings UI are separate contributions under [#144](https://github.com/vahapogut/antigravity-add-model/issues/144).

- Create ChatGPTPlan(directory, codec) with the addon's existing SecretCodec; no API keys or Codex credential files are used.
- login(options, openBrowser) opens the system browser. A stable per-host ID and account-specific issued client ID are retained. State, PKCE, nonce, signature, issuer, audience and account identity are validated before storage changes.
- list() returns account labels, connection and consent state, never tokens or client IDs. token(id, signal) is for trusted main-process code only; never expose its result through renderer IPC or logs.
- Tokens are encrypted using the supplied codec and written atomically. Refreshes use an exclusive file lock across processes. An abandoned lock is not stolen: close addon processes before recovering it.
- Refresh rotation is persisted before further identity validation; unverified credentials cannot be used. Expired or rejected pending identity tokens may be renewed once, but replacement identity validation is required before access is returned. Terminal revocation clears credentials, while transient failures preserve them.
- disconnect(id) cancels registered local requests, attempts bounded remote revocation and clears local credentials. An unconfirmed remote revocation is reported explicitly; disconnect the app in ChatGPT settings if needed.
- If encrypted credentials become unreadable, reconnecting reuses the saved client/subject binding without an optional ID-token hint. Failed or cancelled reauthorization preserves the previous registration.
- The account file is local-only chatgpt_accounts.json, beside the addon's configuration. Do not export it, copy it to another machine or include it in bug reports.

## Validation scope

Automated tests use temporary directories and a mock issuer with test-only signing keys. They do not use a real account, modify the vendor app, include #139 or claim a live tool round trip. Clean standalone deployment, live tools, planner/executor switching and concurrent conversations must be reported separately before the full integration is ready.

## Official references

- [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
- [Profiles and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)
- [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)

## Catalog and Responses transport (part 2)

The account catalog preserves server ordering and lists only models with visibility=list. It caches metadata for five minutes per account; explicit refresh bypasses the cache and credentials are checked even on cache hits. Models store an account reference, never tokens.

Subscription requests use only https://api.openai.com/v1/responses with store:false and stream:true. Native instructions, history, local function calls and tool results are translated through the existing Responses translator. Unsupported subscription fields are removed; local functions are namespaced. Opaque reasoning replay is bounded and isolated by structured conversation/account/model identity and exact tool call arguments.

No API keys, custom headers, arbitrary endpoints or disabled TLS validation are accepted for this provider. Failures never silently choose API billing or another provider. Confirmed shared-plan exhaustion pauses that account until explicit retry. Truncated or failed streams do not report success or repeat tools. Successful generation probes require actual text.

The manager exposes catalog discovery and atomic batch creation for the later settings UI. No renderer IPC or settings screen is added in this part. Context limits default conservatively to 32,768 when the catalog omits them; verify the real model limit before long conversations. This is local accounting, not a claim about provider limits.
