# ChatGPT plan models

Connect an eligible ChatGPT account using the official [Sign in with ChatGPT flow for open-source/local apps](https://developers.openai.com/siwc/token-sharing-open-source). This is separate from the OpenAI API-key provider. Availability and usage limits depend on your account, workspace and OpenAI's preview rollout. No existing Codex credentials are imported.

## Connect and select a model

1. Open the addon's custom model manager and choose **ChatGPT plan**.
2. Select a saved account or **Add another ChatGPT account**, then choose **Continue with ChatGPT**. Complete registration and consent in your system browser. A returning account reuses its registration and this machine's host ID.
3. If you signed in without granting plan usage, choose **Enable ChatGPT plan use** before requesting models.
4. Choose **Load ChatGPT models**, search the checklist and select one or several models. **Select visible** selects the current search results; selections and per-model context edits survive filtering and failed requests. Review each context limit and choose **Add selected models** to save the batch together. Already-saved entries show **Added** and are not overwritten. **Refresh models** refreshes the account's catalog. The model IDs and order come from the account, not a hard-coded list.
5. Select a saved entry in Antigravity. Its label includes **ChatGPT plan**, the account label and a short account identifier. Orchestrator and Executor availability are separate opt-in checkboxes applied to the selected batch. Account reconnect/sign-out controls are under **Account settings**.

If the catalog does not report a context limit, the addon initially uses a conservative 32,768-token local limit. Verify the selected model's limits before increasing it. The saved output budget is used for the addon's local context accounting; it is not sent as `max_output_tokens`, which this preview route does not accept.

**Manage usage** opens [ChatGPT Settings → Usage](https://chatgpt.com/settings/usage). Usage is shared with other apps using your plan; this does not create a separate allowance. A confirmed plan usage-limit error pauses that saved account across restarts. After resolving the limit, choose **Retry ChatGPT plan** explicitly. The addon does not silently switch to paid API-key billing.

## Credentials and sign-out

Registrations are stored in `chatgpt_accounts.json` beside the addon's other private settings. Tokens are encrypted with the existing local secret codec, never sent to the renderer, and excluded from model exports. Saved models contain only an opaque account reference. Importing such a model on another machine does not transfer a login: reconnect and add a model there.

Access renewal is serialized with a local lock to avoid races with rotating refresh tokens. If the process stops while owning `chatgpt_accounts.json.lock`, close all addon instances before recovering the stale lock. Do not remove a lock while another process is active. Revoked credentials require reconnecting the account; temporary failures preserve the stored session.

**Sign out** cancels local requests for that account, attempts remote refresh-token revocation with bounded retry, and clears its local tokens. The account/client registration and host ID remain for later sign-in. If remote revocation cannot be confirmed, the UI says so; disconnect the app in ChatGPT Settings as well. Never copy this credential file into source control, support reports or a shared Drive folder.

## Transport and limits

OAuth, catalog and inference requests trust the operating system's certificate roots alongside Node's bundled roots when the runtime supports `tls.getCACertificates('system')`. Certificate-chain and hostname checks remain enabled. This supports environments with trusted HTTPS inspection certificates without accepting arbitrary/self-signed certificates. A TLS trust failure is reported separately from cancellation. The addon does not edit the machine's trust store.

The account's validated catalog is cached in memory for up to five minutes; adding multiple models uses it without another discovery request per model. Credentials and plan permission are checked even when using cached metadata. Refresh explicitly to request a new catalog. Saving validates the entire batch before one atomic write; a failure leaves the selection available for retry.

Requests use the fixed public `https://api.openai.com/v1/responses` endpoint, `store: false`, `stream: true`, and the complete translated history. System instructions become Responses instructions. Local function tools are grouped in a namespace. Opaque reasoning needed for tool continuations is cached briefly in memory, isolated by structured conversation ID, account, model and matching call arguments. No reasoning is reconstructed from prompt text.

Only `response.completed` is success. Incomplete, disconnected or failed streams remain failures; partial output is never automatically replayed. Function calls remain buffered until successful completion. Subscription error codes and sanitized provider request IDs are preserved for troubleshooting, without exposing provider bodies or tokens. Unsupported preview parameters are omitted. API URLs, custom headers, extra body overrides and API keys cannot override the plan transport.

This integration uses client-side Antigravity tools, not hosted Responses tools or Codex app-server. It does not change Antigravity's renderer, native quota checks or task engine. Native orchestration and account eligibility still require validation in the installed app; automated mock-provider tests do not establish live OAuth or plan access.

Official contracts: [registration](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions), [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).
