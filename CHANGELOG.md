# Changelog

### Unreleased — ChatGPT subscription catalog and Responses transport

- Add account-specific catalogs and subscription-only Responses requests, with local tool/history translation and no automatic paid-API fallback.

### Unreleased — ChatGPT account sign-in and storage

- Recover pending token renewal after identity-validation outages and permit reconnection when stored credentials cannot be decrypted.

- Add opt-in ChatGPT registration, verified sign-in, encrypted account storage, serialized refresh and sign-out. Model transport and settings UI follow separately.

Release history preserved from the project README. Historical entries describe the behavior of their release; see [compatibility and recovery](docs/compatibility.md) for current installation guidance.

### Unreleased — Custom Models in Antigravity 2.43 settings

- **Custom Models** is back in the settings of Antigravity 2.43, which split **Models & Usage** into **Models** and **Usage** and translates their titles. The controls are on **Settings → Models**, or on **Usage** for accounts without a **Models** screen, in every display language and also in a narrow window. The search box in the model picker works in every display language too, and the picker reloads its list after you add, change or delete a model. See [compatibility](docs/compatibility.md#standalone-243-separate-models-and-usage-screens) (#152, #153).
- README: new screenshots from Antigravity itself.

### Unreleased — Antigravity's own gateway mode

- README: a section on the gateway mode of Antigravity 2.15.0 and `agy` 1.2.15, which sends every model request to one address, without a Google sign-in and without this addon. It compares the two, gives a sample `config.json`, and shows how to use the optional gateway as that address. The compatibility guide explains why models saved in the addon are not available in that mode. Both follow Google's documentation and have not been tested with Antigravity itself.

### Unreleased — Subagent types on custom models

- `subagentTypeMap` in `addon_settings.json` picks the model for a kind of subagent by its `TypeName`, such as `browser`. Antigravity tells the parent to start browser subagents on `flash`, so under a custom parent they ran on Gemini and could fail with a Google quota error. `"browser": "inherit"` keeps them on the custom parent's model; a saved name or `@` alias sends them to that model under any parent. A parent that names a custom model keeps its choice, types without an entry behave as before, and a missing or disabled target is an error (#126). See [subagent types](docs/configuration.md#route-subagent-types-to-a-model).

## v2.2.0 — 2026-12-16

The first tagged release since v2.0.3. It collects every change that was listed as Unreleased after v2.1.1, newest first. Install and upgrade as before (`git pull`, `npm ci --ignore-scripts`, `npm run build`, then the installer); see [compatibility and recovery](docs/compatibility.md).

### Linux package upgrades

- A pacman hook template in `scripts/linux/` re-applies the patch after the Antigravity package is installed or upgraded, and the docs explain how to set it up and how to restart with the same launch flags. On Linux, the addon also shows a notification once when a package upgrade replaced `app.asar` with an unpatched one while Antigravity was running (#115). See [re-apply after a Linux package upgrade](docs/compatibility.md#re-apply-the-patch-after-a-linux-package-upgrade).

### Native requests in Diagnostics

- Diagnostics now lists native generation requests that the proxy forwards to Google, with the model they asked for and whether they went to Google directly or through the account pool, so you can see which requests used Google quota. Custom model requests that asked for a different model, such as a routed subagent, show the model they asked for (#114).

### Native overflow model

- `nativeOverflowModel` in `addon_settings.json` sends a native generation request to a saved custom model when Google refuses it for quota (HTTP 429 or `RESOURCE_EXHAUSTED`), after the account pool has given up and before any output reached Antigravity. A 403 still reaches Antigravity. The switch is logged and shown in Diagnostics; if the model is missing or disabled, Google's error is returned as before (#113). See [native overflow model](docs/configuration.md#native-overflow-model).

### Model aliases

- `modelAliases` in `addon_settings.json` gives saved custom models `@` names, such as `@review`, so `GEMINI.md` rules survive renaming or replacing a model. Aliases work in `invoke_subagent` `Model`, in `subagentTierMap` values and in `delegate_to_model`. An unknown alias, or one whose target is missing or disabled, is an error. The proxy logs where each alias points, and `list_custom_models` lists aliases with their targets (#113). See [model aliases](docs/configuration.md#model-aliases).

### Native subagent tiers on custom models

- `subagentTierMap` in `addon_settings.json` maps a built-in parent's native subagent tiers (`inherit` or omitted, `flash_lite`, `flash`, `pro`) to saved custom models, so those children stop using Google quota. Custom parents and unmapped tiers keep today's behavior, and a missing or disabled target is an error (#113). See [tier map](docs/configuration.md#map-native-subagent-tiers-to-custom-models).

### Hide native models in the picker

- New optional `addon_settings.json` beside `custom_models.json` for settings that apply to the whole addon. Its first setting, `hiddenNativeModels`, removes the listed native model IDs from the model picker, for example models your plan can't use. Their catalog entries and role flags stay, and the proxy logs the native IDs it sees so you can copy them. Nothing changes without the file (#122). See [addon settings](docs/configuration.md#addon-settings).

### Provider model IDs with spaces

- The model editor refused any **Provider model ID** that contained a space, and showed the same message for an empty field. Some providers use spaces in their model IDs, so these could only be added by editing `custom_models.json` by hand (#129). Such IDs now save and are sent to the provider as entered. The generated saved name replaces the spaces with hyphens, for example `models/ollama/Qwen-3-Coder`. An empty field shows `Enter the provider model ID.`

### Native Google generation idle timeout

- Official Google model requests forwarded by the addon were closed after 60 seconds without socket activity, producing a local HTTP 504 with `Google API request timed out`. Generation requests now allow ten minutes of inactivity so a thinking model can start or continue a slow response. Metadata requests keep the one-minute limit, and client cancellation still closes the upstream connection.

### Model files saved with a byte order mark

- `custom_models.json` and `custom_model_identities.json` saved with a UTF-8 byte order mark, as Windows PowerShell 5.1 writes them, failed to load with `SyntaxError: Unexpected token`. Both files now load with or without the mark. The fix comes from #119.

### Standalone 2.40 language-server defaults

- Standalone Antigravity 2.40.0 failed preflight with `UNSUPPORTED_RUNTIME: dist/lsDefaults.js: unrecognized spread in baseLsArgs`, because `baseLsArgs` gained an optional `--http_server_port` flag before the CSRF flag. The installer now accepts exactly that spread next to the CSRF one and still refuses any other spread, so nothing can override the endpoint arguments. The shared defaults module stays unchanged. The contributor ran preflight and deployment on an installed Windows 2.40.0 and used a local model in the picker for chat and a small agent task (#121).

### Long streamed answers

- A custom-model answer that was still streaming was cut off when the attempt reached `timeout` (default two minutes), and Antigravity showed the turn as failed, for example "Agent execution terminated due to error" on a subagent. Long answers from slow or large-context models, such as a subagent writing a big file, could hit this. The limit now applies only until output starts; after that, `idleTimeout` (default 30 seconds without data) ends a stream that stalls. A non-streamed answer must still arrive within `timeout`. This may be the failure reported in #84.

### Tool results for Google-format models

- A custom model that uses the Google format no longer gets tool results in model turns. Antigravity's history can carry them there, while the Gemini API takes them only in user turns, so a continuation after a tool call could be rejected. Turns that hold nothing but tool results are now sent with the user role; tool calls, their IDs and signatures, and mixed turns are unchanged. The fix and its test come from #103.

### Effort groups

- Saved models can share an `effortGroup`. Entries with the same group `id` show as one picker row with the native **Thinking effort** submenu, like the native Gemini models, instead of one row per effort. Each entry still sends its own `reasoningEffort`. Without `effortGroup`, the catalog is unchanged. Group rows use `custom-<id>` and entries `custom-<id>-<suffix>`, so they cannot replace native IDs; duplicate groups are rejected on save and import. See [Effort groups](docs/configuration.md#effort-groups) (#106).

### Linux restore data under sudo, test logs

- On Linux, a system-wide installation such as `/opt/antigravity` is patched through `sudo`, so its restore data goes to root's home. A later run as the user found none and only reported that the app was already patched. The error now names the directory it searched and points to running the installer the same way or setting `ANTIGRAVITY_ADDON_STATE_DIR`; [compatibility](docs/compatibility.md) describes the `sudo` case (#112).
- The test suite no longer writes to the real Antigravity log. Outside Electron, `electron-log` used `~/.config/Antigravity/logs/main.log`, so fixture requests and a simulated "Port N is occupied" startup failure from `standalone-service.test.ts` appeared in the user's log. Tests now log to their temporary state directory (#112).

### OpenAI Responses API format

- New API format `responses` (**OpenAI Responses** in the model dialog) for endpoints that only offer the Responses API. Requests go to `/responses` and carry the whole conversation; text, reasoning summaries, function calls, usage and streaming are translated to the native format. Requests send `store: false`, because the Responses API otherwise keeps responses on the provider side while Chat Completions does not; set `store` in `extraBody` to change it. Only function tools are translated (#101).

### IDE 2.10.0 hub launcher

- Windows Antigravity IDE 2.10.0 (commit `e7125479`) keeps the 2.9.0 launcher environment literal and its `out/main.js` still reads `jetski.cloudCodeUrl` in `getBaseUrl`. Preflight accepts the release through the same single-anchor check, so `ide:apply` re-injects `CLOUD_CODE_URL` instead of failing with `UNSUPPORTED_IDE`. `ide:check` and `ide:apply` were run against an installed Windows build (#102, #104).

### subagents from Gemini parents, SessionStart hooks, stringified tool arguments

- A custom model started as a subagent from a built-in Gemini parent failed with "The latest turn, system instructions and tools exceed the configured contextWindow" while the same model worked as its own subagent. Antigravity builds that child request for the parent's model, so it asked for Gemini's output limit (about 65k tokens), and the proxy reserved all of it out of the custom model's `contextWindow` and sent it as the provider's output limit. That request limit is now capped at the output limit advertised for the custom model; a saved `maxOutputTokens` still wins. The error now also gives the estimate and the room left (#98).
- With a `SessionStart` hook configured, every subagent routed to a custom model failed with HTTP 409 ("A subagent routing marker must belong to the initial child prompt"), because the hook's injected message came before the child's prompt. Leading hook messages are now skipped when looking for the initial prompt; markers in later messages are still rejected (#95).
- Tool arguments that a custom model sends as a JSON string where the tool expects an object, most often `call_mcp_tool`'s `Arguments`, are parsed into an object. Parameters declared as strings, arrays and malformed JSON are left as they are (#96).

### terms of service note

- README: a note near the top says the addon is unofficial, what it changes in Antigravity's traffic (native requests forwarded with the Antigravity sign-in, the model list changed, the optional account pool calling Cloud Code itself), and that Google's terms may not allow this (#93).

### /btw after subagents

- `/btw` and forked conversations work after the parent conversation started a subagent. They carry a copy of the parent's `invoke_subagent` history under a new conversation ID, which the proxy rejected with HTTP 409 ("Subagent tool history belongs to another parent conversation"). That history is now treated like expired routing history: the marker is removed and nothing is rebound. Requests from a running subagent are still checked strictly (#87, #88).
- Docs: custom models fail in Antigravity's API-project usage mode, which bypasses the Cloud Code endpoints (#86). On AICode-routed accounts the Orchestrator and Executor dropdowns keep listing only native models, as confirmed in #85.

### Orchestrator and Executor dropdowns (opt-in)

- A saved model can opt into Antigravity's native **Orchestrator Model** and **Executor Model** dropdowns with `nativeRoles` (`orchestrator`, `executor` or both), set under **Advanced settings** or in JSON. It is off by default (#75, #80).
- With at least one opted-in model, the proxy adds those models' catalog IDs to the `orchestrator-model-roles` experiment flag in `/v1internal:listExperiments`, on the same route as the model catalog. Nothing else in the response changes, and an unexpected response passes through as is. Without an opted-in model the request is forwarded untouched and no identities are allocated.
- Accounts that Google routes to AICode read experiment flags elsewhere, so the dropdowns do not list custom models there. The dropdowns have not yet been checked live on a Cloud Code-routed account.

### Max reasoning effort

- The model dialog's **Reasoning effort** offered `max`, but saving it failed validation. `max` is accepted now and sent as `reasoning_effort` to OpenAI-compatible providers. The compaction effort still stops at `xhigh` (#82).

### IDE 2.9.0

- `ide:check` and `ide:apply` recognize Antigravity IDE 2.9.0 (Linux build, commit `0218207…`). The hub still reads `CLOUD_CODE_URL` and the extension layout is unchanged, but the launcher's environment literal gained `AGY_REQUIRE_AUTHENTICATED_UI_BOOTSTRAP_ENV` and the vscode namespace alias is `l`, so the injection anchor is now selected from a layout table instead of one fixed string. A 2.9.0 build whose launcher does not match the inspected shape is still refused without changing files.
- Verified with read-only preflight, apply, restore and the resulting hub environment on that Linux build. Live use then confirmed the native picker, model selection and a streamed chat reply.

### Duplicate model names and inherited subagent models

- A model name that appears more than once in `custom_models.json` no longer gets a second native picker identity. Only the first entry is active, and the model list says so for the others. A blank display name falls back to the provider model ID, then to the short model name (#76).
- An inherited subagent whose request arrives on a different custom model keeps that model instead of being switched back to the parent's model. This lets separate Orchestrator and Executor endpoints work; an explicit subagent model still takes precedence (#77).

### IDE 2.7.0

- `ide:check` and `ide:apply` recognize Antigravity IDE 2.7.0 (macOS build, commit `71bedb45…`), which keeps the 2.6.0 extension layout, instead of reporting `UNSUPPORTED_IDE` (#59). It goes through the same `out/main.js` and hub launcher checks as 2.6.0, so a 2.7.0 build with different launcher code is still refused without changes. Each known release commit is now tied to its IDE version.

### Restore data outside the installation

- The standalone installer keeps its restore data (manifest and original backup) in a per-user directory instead of `resources/.antigravity-model-patch`: `%LOCALAPPDATA%antigravity-add-model`, `~/Library/Application Support/antigravity-add-model` or `~/.local/state/antigravity-add-model`. The copy inside the installation pushed vendor paths past the 260-character Windows limit, and the Antigravity updater then failed with "Could not close Antigravity" (#66).
- Restore data left inside the installation by 2.0.x is still read. The next deployment moves it out, and a restore removes it.
- A successful restore removes the restore data, and a deployment keeps only the backup of the installed version. After an app update, the restore data of the replaced version no longer makes `update:check` refuse; a change to the same version is still refused.

### Standalone 2.32 to 2.35 startup layout

- Recognize the standalone launcher's shared `lsDefaults.baseLsArgs` layout instead of rejecting its spread arguments with `UNSUPPORTED_RUNTIME`. Inspect the imported module without evaluating vendor code; retain rejection of unknown spreads, endpoint overrides and altered defaults.
- Redirect only local startup arguments, leaving `lsDefaults.js` unchanged for WSL and other launchers. Preserve environment-based CSRF and stdin host-bridge authentication, with regression coverage for the new layout and existing inline-endpoint releases.
- Verify read-only preflight against Windows 2.35.2 and deployment/reapplication/restoration on a separate copy of its real archive. After installation, the tester reported successful native UI use and tool execution without observed errors; the exact model and per-tool results were not recorded. See [compatibility and validation scope](docs/compatibility.md#standalone-2352-shared-language-server-defaults).
- The same checks accept the first variant of this layout in 2.32 and 2.33, where `baseLsArgs` receives four options and lists `--csrf_token` as two plain entries. Fixtures cover both variants; the 2.32/2.33 variant was confirmed on real installations with an earlier adapter (#57). Fixes the `spread arguments are not a recognized startup layout` refusal reported for 2.32 to 2.35 (#56, #62, #63, #64, #65).

### Local hardening

- Text attachments are resolved with the same local file URL check as the request translators. File URLs that name another host are rejected in both places.
- The proxy listens on both loopback addresses (`127.0.0.1` and `[::1]`) of its port. If either side is already taken, it moves to another port in dynamic mode and reports the port as occupied when the port is fixed.
- Saved credentials still kept in the retired `fallback:` form are re-encrypted when the configuration is loaded. The migration to the encrypted format no longer leaves `custom_models.json.bak` behind, and an existing copy that still holds a readable credential is removed on the next load.
- `proxy:start -- --open` opens the browser manager with a single-use sign-in code that is valid for one minute, and no longer prints the management URL. Without `--open` the URL is printed as before. A service started by an earlier version must be stopped and started again before `--open` works.
- The gateway login page falls back to `/` for a `next` value whose path starts with two slashes.
- For IDE 2.6.0, `ide:restore` writes only that installation's launcher, and both restore and re-apply require the saved original to match the patched launcher. A mismatch stops `ide:apply` with `LAUNCHER_CHANGED`; repair or reinstall the IDE, then apply again.

### Windows update check timeout

- `update:check` and `update:prepare` now allow the Windows mutex check up to 60 seconds instead of 15. The check compiles a small C# helper through PowerShell `Add-Type` on every run, and on a busy machine that alone took longer than 15 seconds. The check then reported the mutexes as unavailable and blocked update preparation even with nothing running.

### macOS clone command

- Add `npm run mac:clone`, an opt-in command that copies the official Antigravity app to `~/Applications/Antigravity (add-model).app`, patches only the copy, gives it its own bundle identifier and user data folder, updates `ElectronAsarIntegrity` to the patched `app.asar` header hash, and re-signs it ad hoc from the inside out with the original entitlements. It refuses any destination that is or resolves into the official app, and can be re-run after an official update. See [compatibility and recovery](docs/compatibility.md).
- `deploy.mjs` still patches in place, and now prints a warning when the target is a macOS `.app`, because patching in place invalidates its code signature.
- Verified on macOS 15.7 (arm64) with official Antigravity 2.29.0: clone build, `codesign --verify --deep --strict` passing on the clone, and launching and using the clone. Not verified: how the official updater behaves inside the clone, Intel Macs, other Antigravity versions. Tests stub `codesign` and the plist tools, so they run on every platform without a real signed app.

### IDE 2.6.0 native models and VS Code extension

- Address [issue #46](https://github.com/vahapogut/antigravity-add-model/issues/46): pass the proxy to the IDE 2.6.0 `agy` hub as `CLOUD_CODE_URL` instead of `AGY_LLM_GATEWAY_URL`. The gateway variable switched the hub to gateway mode, so the picker listed only saved models and the native Google models disappeared. `ide:apply` upgrades a launcher patched by the earlier release from its saved original, and `ide:status` reports `launcherUpdateNeeded` until then. Managed launch sets the same variable.
- Ask Google for the native model catalog on the same account endpoint as generation, looking up the route first when it is not known yet (for example after a proxy restart). Log the HTTP status or network error when the native catalog or Google model list is unavailable, instead of silently listing saved models only.
- Address [issue #47](https://github.com/vahapogut/antigravity-add-model/issues/47): document the Google Antigravity extension for VS Code. Extension 1.11.0 passes VS Code's environment to the same `agy --hub` backend, so starting VS Code with `CLOUD_CODE_URL` pointing at the proxy needs no file changes. See [VS Code extension](docs/vscode.md). Neither route has been confirmed end to end on Windows yet.

### Windows 2.0.6 native picker verification

- Document the manually verified Windows 10 / standalone Antigravity 2.0.6 case where the Language Server called the hard-coded Cloud Code model-list endpoint instead of the local proxy. Record the exact post-patch request path, proxy log signatures, fixed port (50999), recovery safeguards and environment details that were not captured. The endpoint patch and binary-patch regression tests already exist; this entry adds reproducible verification notes rather than duplicating the implementation.

### Automatic workspace artifact metadata correction

- Prevent custom models from classifying ordinary workspace files as artifacts by sending optional `ArtifactMetadata`. Use the current native IDE workspace paths, artifact directory and tool schema to remove the misplaced field before execution, without changing the requested path, contents or overwrite setting. Genuine artifact calls and ambiguous/custom contexts remain unchanged.
- Apply the correction to OpenAI, Anthropic and Google response formats, including streaming and JSON fallback. Record reasoning against the corrected tool arguments so the next tool turn can still recover its history. Include the new module in standalone deployment.
- Verify on Windows Antigravity IDE 2.5.5 with a real OpenRouter model: normal file creation/editing, genuine artifact creation, and a deliberately malformed metadata call corrected automatically on its first attempt. All 1,607 tests pass (two existing skips); see [live verification](docs/verification-artifact-metadata.md).

### Dependency security updates

- Upgrade Chrome DevTools MCP to 1.12.0, Electron Updater to 6.8.11 and Vitest to 4.1.12. Refresh vulnerable transitive dependencies, including the updater's redirect handling, HTTP request parsing, YAML/URI parsing, and the test/build toolchain.
- Upgrade the optional gateway's Undici HTTP client to 7.30.1 and raise its minimum supported dependency version. Keep reproducible lockfiles for both installations.
- On 2026-10-24, `npm audit` reports zero known vulnerabilities for both the main project (including development dependencies) and the gateway, down from 14 and 1 affected package records respectively. Clean installs, both builds, 1,537 main-project tests, 242 gateway tests and the desktop-to-gateway integration check pass; two existing main-project tests remain skipped.

### Preserve reasoning across tool calls

- Address the reasoning loss reported in [PR #29](https://github.com/vahapogut/antigravity-add-model/pull/29): use one assistant-message mapping for normal and tool-call history so each turn retains its own `reasoning_content`, separate from visible text. Preserve tool identifiers, arguments, results and message order.
- Preserve provider reasoning in nonstreaming tool-call responses, including recognized DSML calls, so subsequent requests can replay it. Add regression coverage for sequential and parallel calls, response round trips and local HTTP continuations. Provider-specific use of reasoning remains outside this protocol-level guarantee.
- Recover completed tool-turn reasoning when the native IDE omits thought parts from history. Keep recovery bounded and in memory, scoped to the conversation, configured provider and exact tool-call group; reject missing identity, changed calls, ambiguous reused IDs and failed responses. Clear recovery state on service shutdown.
- Verify two real native file reads and successful continuation in Antigravity IDE 2.5.5 with OpenRouter's Nemotron 3.5 Lightning (free). All three response-to-history reasoning fingerprints matched; see [live test results and boundaries](docs/verification-pr29.md).

### Account fleet and visible context estimate

- Add collapsible Google account cards with enable/disable, label editing, removal, per-pool Preferred/Automatic selection and a native fallback switch. Preserve each pool's credentials, project and quotas; serialize mutations to prevent stale saves from overwriting account changes.
- Display Gemini and Claude quotas with provider-reported plan labels and relative reset times. Scope quota observations by credentials, OAuth client, project and endpoint; handle structured quota failures and bounded retry/reset metadata while retaining exact-model Cloud Code fallback.
- Add a read-only context ring beside recognized native model selectors. Label visible transcript estimates with `~` and unavailable usage with `?`; preserve configured limits and offer an explicit, bounded public catalog lookup for missing limits. Handle conversation/model switches, compaction, renderer replacement and stale responses without rewriting configuration.
- Verify real Antigravity 2.23.1 message generation, model switching, compaction, account controls, full restart and conversation continuation with a local deterministic provider. See [test results and boundaries](docs/verification-pr28.md).

### Compaction resume and account panel fixes

- Address [issue #26](https://github.com/vahapogut/antigravity-add-model/issues/26): remove historical subagent route markers from JSON `initialPrompt` snapshots before scanning active routes. Compacted parent conversations can resume after a proxy restart without binding to a quoted child route; actual expired, ambiguous or parent-replacing routes still fail explicitly.
- Address [issue #25](https://github.com/vahapogut/antigravity-add-model/issues/25): read grouped and top-level Google quota buckets together, retaining distinct quota families and unknown values. Display a shared Google email once with all assigned model pools, keeping each pool's credentials, project, quotas and actions separate.
- Preserve model-list scroll position after deletion and return keyboard focus to an adjacent model without scrolling. Build replacement content before swapping it into the page, and respect focus changes while a refresh is pending.

### Account quota controls and model search

- Add grouped Google quota cards with supplied reset times to desktop settings and the IDE web manager, plus per-pool preferred-account, reconnect and removal actions. Preserve new OAuth tokens during reconnect and retain the owning model when querying accounts across multiple pools.
- Add opt-in native quota failover through one explicitly configured matching pool. Preserve upstream-model quota scope, account concurrency until stream completion, bounded deadlines and cancellation, including interrupted responses and proxy shutdown.
- Add keyboard search to the standalone model dropdown.
- Update OpenCode discovery and keyless requests to the documented inference API. Preserve saved endpoints and real tool declarations, scope provider-specific handling correctly, and report service restrictions without pretending successful generation. The current public free endpoint returned a client-restriction 403 in live testing; see [OpenCode setup](docs/providers.md#opencode-and-keyless-requests).

### Windows update blockers and bounded shutdown

- Follow up on [issue #22](https://github.com/vahapogut/antigravity-add-model/issues/22): bound the proxy's shutdown drain, cancel its unfinished upstream requests, and signal the legacy desktop language server concurrently. Cancel pending language-server startup when shutdown begins, so unfinished requests or a late spawn cannot leave that quit path hanging.
- Detect the IDE's actual application, installer and update-readiness mutexes with a read-only Windows probe. Recheck processes and mutexes after backup verification, before restoring files or settings.
- Refuse to report proxy shutdown as successful when an unresponsive service still has a live or uninspectable recorded process; wait for process exit after authenticated shutdown. Preserve unresolved records and never forcibly terminate a process from the service CLI. Avoid sending stale management credentials when the recorded owner has exited.
- Verify the official IDE 2.5.5 installer's running-app gate and the missed setup-mutex defect on Windows: the old preflight reported ready while setup remained open; the new preflight blocked preparation, then passed after setup was canceled. No installation was performed. The reporter's failure persisting after reboot still needs their installation details; see [verification and recovery](docs/compatibility.md#windows-installer-asks-to-close-antigravity).

### Native checkpoint threshold and Windows update preparation

- Address [issue #21](https://github.com/vahapogut/antigravity-add-model/issues/21) with an optional per-model **Compaction threshold (%)**. Preserve actual model capacity, reserve output space, and apply the same validated native settings through the proxy catalog and desktop fallback. Blank settings retain native defaults; see the [85k example](docs/configuration.md#compaction-threshold).
- Cap native custom-model summary output when the model's advertised output limit is below the IDE's default 8,192 tokens, preventing native checkpoint configuration rejection.
- Bridge IDE 2.5.5's validation-before-override behavior with a bounded native catalog compatibility value when explicitly configuring a threshold. Keep the saved/provider context and checkpoint policy based on the actual model capacity; reject budgets too small to safely pass native defaults. Explain the displayed compatibility value in the editor and guide.
- Verify the 85k/8192/50% configuration in Windows IDE 2.5.5 with a local deterministic provider: automatic summary before history trimming, successful native storage without fallback, then a continuation using the stored summary. The UI-created conversation used ordinary native RPC continuations with unchanged configuration; see [validation details](docs/configuration.md#compaction-threshold).
- Add `update:check` and `update:prepare` for [issue #22](https://github.com/vahapogut/antigravity-add-model/issues/22): inspect Windows process identities and verified restore data, restore managed changes, and stop only the authenticated owned proxy. Refuse stale backups and unresolved process blockers; preserve models and credentials. The original installer hang is still awaiting reproduction details; see [recovery guidance](docs/compatibility.md#windows-installer-asks-to-close-antigravity).

### Live IDE compaction verification

- Follow up on [issue #20](https://github.com/vahapogut/antigravity-add-model/issues/20) by recognizing the session-summary template captured from a real IDE 2.5.5 automatic checkpoint. Its summary requests previously retained ordinary chat effort.
- When a custom model explicitly selects a compaction effort, advertise the IDE's per-model checkpoint setting to summarize with that custom model. Inherited settings and built-in model entries keep their existing behavior.
- Verify the complete flow in the Windows IDE UI with a local OpenAI-compatible provider: normal `xhigh`, automatic summary `low`, successful native checkpoint without fallback, then normal `xhigh` with the summary's private verification marker displayed in the reply. No vendor files or summary prompts were injected. Remote reasoning savings and latency were not measured; see [configuration](docs/configuration.md#compaction-effort).

### Antigravity account sign-in and project preparation

- Follow up on [issue #19](https://github.com/vahapogut/antigravity-add-model/issues/19) with **Antigravity account** sign-in using the personal-account OAuth profile from a recognized installed IDE 2.5.5 build. Preserve PKCE, state validation, cancellation and the existing custom-client option; unknown installations report an error without fallback.
- Prepare the Cloud Code project and service endpoint after explicit Antigravity sign-in, with a **Prepare account** action for existing entries. First-time enrollment is limited to the free tier and remains subject to Google's eligibility decisions. Preserve masked credentials, encrypted storage, project and endpoint through refresh, discovery and generation.
- Use a consistent application-owned `User-Agent` across Cloud Code preparation, catalog, quota and generation requests, fixing the catalog 403 encountered during live validation. Retain newly refreshed credentials in encrypted storage even if subsequent account preparation fails or is cancelled.
- Verify a real account on **2026-10-14** with browser OAuth through the recognized official IDE 2.5.5 profile, project preparation, catalog access (HTTP 200, 19 models), quota access (HTTP 200), forced token refresh with encrypted persistence, and `gemini-2.5-flash` generation (HTTP 200, `OK`). Two-account HTTP 429 rotation remains verified with local fixtures only; see [validation details](docs/configuration.md#verified-google-account-flow).

### Local proxy security and provider onboarding

- Address the security findings in [issue #17](https://github.com/vahapogut/antigravity-add-model/issues/17): validate Host/Origin on desktop and IDE proxy routes while preserving native localhost calls; bind desktop model-list forwarding to the current owned language server; restrict authenticated non-image downloads to Google API HTTPS hosts without following redirects. Keep the IDE service isolated from desktop LS origins.
- Send credential-store diagnostics directly through the persisted logger using fixed messages without raw exceptions. Add an installer regression confirming that source maps and unrelated build files stay outside the addon. Add a [Spanish getting-started guide](README_es.md).
- Add the optional [Workers AI setup wizard](docs/workers-ai-setup.md) suggested in [issue #18](https://github.com/vahapogut/antigravity-add-model/issues/18): use an existing token or explicitly create an account-scoped expiring token, discover/select models, encrypt saved credentials and rotate only the chosen account's entries. Read-only verification checks catalog access; setup never runs generation or creates token managers.
- Improve [Google account-pool guidance](docs/configuration.md#google-cloud-code-account-pools) for [issue #19](https://github.com/vahapogut/antigravity-add-model/issues/19), distinguish access denial, rate limits and service unavailability without exposing provider error bodies, and make account tests use the saved model endpoint.

### Fallback configuration guide

- Address [issue #16](https://github.com/vahapogut/antigravity-add-model/issues/16) with [fallback-chain examples](docs/providers.md#fallback-chains-for-rate-limited-providers) for parallel agent workloads, dated Workers AI limits and the Unified billing requirement for the higher paid-model limit.
- Explain saved-name references, one-level chains, retry budgets, tool compatibility and the MCP delegation exception. Clarify that ordered failover does not guarantee combined throughput; no runtime behavior changed.

### IDE MCP delegation and native routing recovery

- Restore native Cloud Code routing after proxy restart, bearer refresh or cache expiry by looking up the same account's tier before forwarding generation. Preserve production/daily endpoint selection without retrying generation against another endpoint. Bound discovery time, response size and concurrent cache state; propagate cancellation and explicit discovery failures.
- Add `list_custom_models` and `delegate_to_model` through an authenticated local MCP server. IDE parents can send isolated text tasks to enabled saved custom models with exact selection, paginated discovery, bounded concurrency and cancellation. This is a text-only worker: it does not add the standalone runtime's native `invoke_subagent` tool, child UI, file access or terminal tools to the IDE.
- Add `npm run ide:mcp -- apply/status/restore` with comment-preserving edits, integrity-checked backups and conflict-safe recovery, including the IDE's comment-only starter configuration. Document installation, the verified global config location and [live validation limits](docs/ide.md#validation-boundary).
- Verify the complete flow in Windows IDE 2.5.5: the real Google Gemini 3.8 Flash High parent called both MCP tools after user approval, delegated to a local deterministic custom provider, and displayed its unique verification marker in the final reply. This validates text-only MCP delegation, not native child-agent UI or a paid custom provider.
- Also verify real remote delegation through OpenRouter's `nvidia/nemotron-3.5-lightning:free` endpoint: one successful HTTPS generation, matching response hashes through MCP and the final Gemini reply, and the expected arithmetic result displayed in the actual IDE. The model's input/output prices were zero at test time; provider credentials stay in encrypted local configuration.

### Custom model selection for subagents

- Extend custom subagent model selection to built-in Google/Cloud Code parents. Expose custom selectors in their tool schema, preserve wrapped responses, decode compressed JSON/SSE safely, and report routing errors without forwarding invalid tool calls. Add local HTTP coverage for first-child routing, stream framing and native response compatibility.
- Support enabled configured models in `invoke_subagent` alongside Antigravity's native model tiers. Resolve saved model names without ambiguous aliases or silent fallback from unknown/disabled selections; see [configuration](docs/configuration.md#subagent-model-selection).
- Isolate each spawn with a temporary route established from the child's prompt before the parent tool result arrives. Avoid collisions between parallel ID-less Google calls and restore original tool arguments before provider translation, including Google-to-OpenAI/Anthropic history replay.
- Keep routing state bounded and process-local, with explicit expired-route errors. Add local HTTP regressions for JSON/streaming responses, provider switches, concurrent children, and nested inheritance.

### Settings-surface injection for the Custom Models panel

- Mount the Custom Models panel only on real settings surfaces: the desktop Settings dialog (or `/settings` route) and the owned model-manager page, which now declares `data-testid="settings-view"`. Chat text such as an article or heading mentioning "MCP" or "Models & Usage" no longer attracts the panel.
- Require the mount to be visible settings content: headings inside hidden dialogs, `display: none` subtrees, navigation, articles and code blocks are ignored, and `findRefreshButton` only clicks the settings surface's own refresh button.
- Re-inject instead of leaking: a panel left in a stale parent (or moved into the conversation) is removed and remounted when the Settings dialog reappears; the mutation observer also watches `characterData` and visibility attributes so hiding/showing the dialog reliably adds or removes the panel.

### IDE adapter and direct-proxy diagnostics

- Add an Antigravity IDE settings adapter with recognized-layout preflight, comment-preserving edits, hash-checked backups, conflict-safe restore and managed launch. Recognize the official IDE 2.5.5 hidden core endpoint implementation and report its IDE version separately from VS Code 1.107.0. No vendor code or OS startup tasks are changed.
- Fix native IDE account setup by preserving valid HTTP framing for buffered proxy requests and selecting the production Cloud Code host before applying the account tier's upstream choice. Confirmed live Windows IDE 2.5.5 sign-in, native picker selection and streamed chat through a local OpenAI-compatible provider; see the [IDE validation results](docs/ide.md#validation-boundary).
- Replace colliding native placeholder hashes with a persistent identity registry shared by proxy and model-management transports. Preserve IDs across display-name edits and restarts, reserve native/deleted-model assignments, and report native slot exhaustion while keeping direct API aliases usable.
- Add an owned Node proxy service and authenticated loopback model manager using the same actions as the desktop UI. Service lifecycle verifies its own instance, refuses occupied ports and rejects cross-origin browser requests.
- Add bounded direct-request diagnostics with measured latency, provider token usage and recent models, plus an explicit short generation test. No prompts, response text or credentials are retained in diagnostic history.
- Add optional low/medium/high effort variants with copied encrypted credentials and recent-use ordering in the model manager. Variants of the same upstream model share its account cooldown.
- Add adaptive Google account selection, measured request/latency counters, fresh-quota eligibility and model-scoped cooldowns. Honor typed Google retry/reset details without inventing quota refill times.
- Refresh the [feature comparison](docs/feature-parity.md) against upstream v3.7.3, distinguishing verified source behavior from unavailable implementations and separate products.

### Vision model detection and image forwarding

- Fix [issue #11](https://github.com/vahapogut/antigravity-add-model/issues/11): recognize DeepSeek-VL/VL2, Janus/Janus-Pro and supported Flash model names without excluding an entire provider family. Preserve explicit image-support overrides and read native provider `input_modalities` metadata.
- Advertise image capabilities consistently across model-list response shapes and fallbacks. Forward actual image blocks to OpenAI-compatible and Anthropic-compatible endpoints instead of text placeholders, preserving multiple images, local binary files, public URLs and images alongside tool results.
- Keep image files out of the proxy's UTF-8 text-file resolver. Estimate image context separately from base64 text size, and reject invalid image input without retries or fallback requests. Add translator, discovery, model-list and full desktop HTTP regressions; see [image input setup](docs/configuration.md#image-inputs).

### Complete streamed tool calls

- Adapt the fix discussed in [PR #8](https://github.com/vahapogut/antigravity-add-model/pull/8): validate OpenAI tool arguments with the terminal event's final fragments before emitting any function calls. Valid single and parallel calls complete correctly, while malformed terminal-only calls are rejected without retrying or switching providers.
- Use Gemini's `STOP` finish reason for completed OpenAI-compatible and Anthropic tool calls. Preserve calls when reasoning arrives in the terminal event, and wait for completion before emitting buffered DSML calls.
- Flush pending text and validated calls when an OpenAI-compatible endpoint ends with `[DONE]` without a separate finish event. Add HTTP and translator regressions for fragmented arguments, mixed existing/new calls, invalid arguments, terminal reasoning, and DSML calls split across events.

### Cloudflare Workers AI and tool-schema bounds

- Add a Cloudflare Workers AI preset to the desktop and optional gateway, with account-specific endpoints, API token configuration, and model discovery through Cloudflare's paginated model search API.
- Fix string-encoded integer constraints such as `minLength: "1"` in tool declarations, reported in [issue #10](https://github.com/vahapogut/antigravity-add-model/issues/10). Normalize schema nodes across OpenAI-compatible, Anthropic, and gateway requests while preserving literal data and the original declarations.
- Add bounded, privacy-preserving desktop HTTP 400/422 schema diagnostics and regressions for JSON/streaming function calls. See [Workers AI setup](docs/providers.md#cloudflare-workers-ai) for account configuration and verification limits.

### Tool failure feedback

- Preserve explanatory text beside tool results when converting conversation history for OpenAI-compatible and Anthropic providers. An empty tool result no longer hides an error sent in a sibling text part.
- Keep tool replies grouped before accompanying feedback and preserve OpenAI assistant text beside tool calls. HTTP regressions verify that a later model request receives the failure and can correct the call.
- Apply the same feedback preservation to the optional gateway and retain declared JSON-schema constraints, including `parametersJsonSchema`, when forwarding its tools to providers.

### File-tool parameter preservation

- Fix a proxy bug matching [issue #7](https://github.com/vahapogut/antigravity-add-model/issues/7): valid file-writing calls could acquire an undeclared `AbsolutePath` argument and be rejected repeatedly.
- Preserve unknown/custom tool arguments, prefer each request's declared schema over historical parameter names, and resolve only explicit aliases without guessing paths from file content or descriptions.
- Apply the fix to OpenAI-compatible and Anthropic JSON/streaming responses, retain `parametersJsonSchema` declarations, and keep schema state isolated between concurrent requests.

### More providers and searchable catalogs

- Add desktop and gateway presets for Together AI, Hugging Face Inference Providers, SambaNova, SiliconFlow, Novita AI, and Alibaba Cloud Model Studio.
- Add gateway routing for DeepSeek, Mistral, xAI, Cerebras, and Fireworks AI, with provider settings and selectors generated from one gateway catalog.
- Add model-catalog search, filtered bulk selection, and import of available context/output limits and image/reasoning metadata without replacing explicit overrides.
- Handle provider-specific model listing, including Together's array response and paginated DashScope and Fireworks catalogs; filter unsupported model types and preserve exact model IDs.
- Document [provider endpoints and setup](docs/providers.md). Model availability, billing, and tool capabilities remain provider- and account-dependent.

### Model management and optional gateway

- Add grouped model editing, duplication, enable/disable, provider/local discovery, JSON/base64 import, and credential-redacted export.
- Add explicit protocols, request overrides, fallback chains, circuit breakers, and aggregate diagnostics.
- Add opt-in Google account sign-in with a user-owned OAuth client, encrypted account storage, token refresh, pool selection, and explicit quota checks.
- Add a separate authenticated gateway with provider-priority routing, web dashboard, SQLite history, replay, pricing estimates, and optional context compaction.
- Add saved remote gateway connections, authenticated alias import, and a read-only Doctor command while retaining vendor runtime hooks and transactional deployment.
- See [feature parity and boundaries](docs/feature-parity.md) for pinned source comparisons and verification limits.

### Antigravity 2.17.0 compatibility
- Reproduced the Windows black screen as `ERR_CERT_AUTHORITY_INVALID` with the old runtime overlay.
- Preserve the installed vendor runtime, including its certificate handling, WSL bridge, updater, and host bridge; add custom-model support through validated hooks.
- Recover recorded overlay installations from verified originals and reject unfamiliar runtime layouts before changing application files.
- Verified local UI startup with the official Windows 2.17.0 executable and language server in an isolated test profile. Authenticated model generation was not tested.

## v2.1.1
- **Critical Fix**: Fixed a startup crash (`a.getState is not a function`) when launching with Antigravity v2.12.2.
- **Architecture**: Removed a hardcoded 500ms page reload during startup that interrupted the Antigravity frontend's state hydration.
- **Compatibility**: Injected missing ContextBridge APIs (`getState`, `showOpenMultipleFolderDialog`, `revealInFilePicker`, `ideAPI`) into `preload.ts` that were introduced in Antigravity v2.12 and are required by the newer frontend renderer.

## v2.1.0
- **TypeScript**: Full migration — all 23 source files converted from JavaScript to TypeScript (`dist/*.js` → `src/*.ts`)
- **New Provider**: OpenRouter support (300+ models via unified API, OpenAI-compatible format)
- **OpenRouter UI**: Provider dropdown, auto-filled URL, connection test, icon & color in Settings modal
- **Dev Experience**: ESLint + Prettier configured with automated `lint`, `format`, `lint:fix` scripts
- **Test Coverage**: Expanded to 137 tests across 6 test files (registry, proxy, modelUtils, translators)
- **Cleanup**: Removed 25+ scratch development artifacts, added `.prettierignore`
- **Architecture**: `ideInstall/` wizard extracted to dedicated TypeScript module

## v2.0.3
- **Architecture**: Extracted Google AI Studio translator to dedicated module
- **Architecture**: Managed proxy state cleanup with proper interval lifecycle
- **New**: Model connectivity test in Settings (green/red status indicator)
- **New**: Automatic request retry with exponential backoff (429/5xx)
- **New**: Configurable `maxRetries` per model
- **Security**: Removed automatic SSL bypass for custom providers
- **Security**: Added 10MB request body size limit (413 on overflow)
- **Security**: Masked CSRF token in console output
- **Security**: Added timeouts to all Google proxy requests (30-60s)
- **Error handling**: Added debug logging to 6 previously-silent catch blocks
- **Error handling**: Proper error propagation in streaming response handlers
- **Fixed**: `deploy.ps1` now uses `$PSScriptRoot` (portable, no hardcoded paths)
- **Documentation**: Updated README with TypeScript architecture, security defaults, troubleshooting
- **Package**: Added `Apache-2.0` license field to `package.json`

## v2.0.2
- **Security**: Replaced `eval()` with safe `repairPartialJson()` (code injection fix)
- **Security**: SSL bypass now only when `allowUnauthorized: true` (not all custom providers)
- **Security**: Removed diagnostic `api_response_raw.json` disk writes
- **Security**: Added 10MB request body size limit
- **Security**: Added 120s configurable API request timeout
- **Error handling**: Added error handlers for streaming and non-streaming API responses
- **Fixed**: `deploy.ps1` hardcoded path to now uses `$PSScriptRoot`
- **Documentation**: Added Security Considerations, Troubleshooting, and Developer Guide

## v2.0.2 (2026-05-24)
- **Critical fix**: Antigravity v2.0.6 update hardcoded `fetchAvailableModels` URL to `daily-cloudcode-pa.googleapis.com`, bypassing the local proxy. Custom models disappeared from the chat dropdown.
- **Binary patch**: The Language Server binary is now automatically patched at build time to replace the hardcoded Google URL with the local proxy URL.
- **URL padding handler**: Added regex-based URL cleanup in the proxy to strip binary patch padding.
- **Model API fallbacks**: Added `GetAvailableModels` redirect, preload network interceptors, and forced page reload for robust model loading across Antigravity versions.

## v2.0.0
- Initial release: multi-provider proxy, API key encryption, streaming, tool calls, custom UI
