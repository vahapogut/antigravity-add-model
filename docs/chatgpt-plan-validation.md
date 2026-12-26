# ChatGPT plan validation — 2026-12-20

This separates automated checks, clean-package deployment, live provider transport and native app behavior. **The split has passed the automated checks and native runtime validation described below.**

## Code under test

Split branches start at upstream 899cd94 (including #146):

| Part                      | Commit  | Automated tests                   | Lint                           |
| ------------------------- | ------- | --------------------------------- | ------------------------------ |
| Account foundation / #147 | 95a129a | 1,887 passed, 3 skipped; 74 files | 0 errors, 88 existing warnings |
| Catalog / Responses       | d7bf562 | 1,904 passed, 3 skipped; 77 files | 0 errors, 88 existing warnings |
| Settings UI               | 4a0aabc | 1,907 passed, 3 skipped; 77 files | 0 errors, 88 existing warnings |

Each part passed npm run build and commits regenerated dist. No new lint warnings. Account tests use temporary directories and a mock issuer. UI tests use an isolated DOM/RPC fixture. Neither is live native-app evidence. #147 also passed GitHub CI on Windows, Linux and macOS.

No branch in this split includes #139, native quota modifications or the separate AICode PR #120.

## Clean-package deployment

A separate validation resources directory was populated from the installer's verified original standalone 2.40.1 backup. The normal installer preflight, deployment and final preflight passed, first for the account foundation and then for all three parts. The live patched installation and its frontend were not used as the package source or modified.

This proves deployment/packaging checks, not a fresh interactive sign-in or native app startup. No vendor package or binary is committed here.

## Live provider transport

[Sanitized result](validation/chatgpt-plan-2026-12-20.json), 2026-12-20 14:36:42–14:36:53 UTC.

An isolated Electron harness loaded the **deployed modules from the clean package** and used a previously authorized ChatGPT account through the normal protected account service. Its refresh locking and OS-backed credential codec were used; no tokens were printed, exported or sent to another endpoint. Reusing existing authorization is not a new OAuth sign-in test.

Provider: ChatGPT plan, gpt-6.3-astra, public Responses API. The harness supplied only synthetic instructions/history and a local fixture_echo function, executed as JavaScript by the harness (no shell, files or native agent actions).

| Test                | Result | Provider calls | Local tool executions | Duration |
| ------------------- | ------ | -------------- | --------------------- | -------- |
| Single conversation | Passed | 2              | 1                     | 5,545 ms |
| Parallel A          | Passed | 2              | 1                     | 4,448 ms |
| Parallel B          | Passed | 2              | 1                     | 4,589 ms |

The concurrent pair completed in 4,589 ms. Each initial response requested exactly one matching function call with an ID and the expected argument. Its result was returned with that ID; the final response contained its own marker exactly once, no other conversation's marker and no extra function call. Natural explanatory wording around the marker was allowed; byte-for-byte answer formatting was not a protocol requirement.

A first harness attempt could not read OS-backed credentials under its new profile. The profile was associated with the existing protected OS encryption state locally; no reauthorization or token-store format change was made. Earlier strict answer-format assertions were replaced by result-identity/count checks. Those attempts are not reported as provider/protocol failures.

## Native app validation completed (follow-up)

[Sanitized native evidence](validation/chatgpt-native-2026-12-20.json).

A complete standalone 2.40.1 copy was deployed from the verified original vendor resources, using the normal installer and separate Electron/native data paths. The original language-server binary hash was verified unchanged. It reused existing protected authorization; the user completed privacy onboarding manually. Existing user conversations were not used for tests.

### Distinguish the two clean-package variants

- **Upstream 899cd94 + ChatGPT split, without #139 or #120:** native app startup and account recognition passed. With UseAICodeMendel enabled, custom entries were visible in addon settings but absent from native role selectors.
- **The same clean copy + separate PR #120 (head 01d2f59d), still without #139:** native role selectors listed the custom models. Integration test commit 455d852 (not part of these ChatGPT PRs); build, 1,910 tests/3 skipped and lint passed, with the same 88 baseline warnings.

PR #120 supplies the AICode role-catalog routing. It remains a separate dependency for orchestration on this AICode-enabled build; no private quota/renderer changes or PR #120 source are included in the ChatGPT split.

### Actual planner/executor switching and native tools

Planner: gpt-6.3-astra through ChatGPT plan. Executor: the existing DeepSeek Flash preset. A synthetic greeting-formatter task required native file reads/edits and a final review, with shell/terminal use explicitly excluded.

The native turn completed in 20 seconds. The sanitized proxy sequence shows **Astra → DeepSeek (five calls) → Astra**, demonstrating implementation handoff and review rather than only a read-only planner answer. The agent changed greeting.cjs and created greeting.examples.json; separate Node verification passed seven functional cases and all five generated examples.

### Two native conversations at once

Two separate native windows had independent prepared drafts and disjoint fixture subfolders. Parallel B was sent first; Parallel C's additional implementation turn was sent while B was running. C's planner request at 12:42:45.836 preceded B's final planner/review request at 12:42:54.167; the combined sanitized sequence records their interleaved requests. Both native turns completed (UI durations 20 seconds and 18 seconds).

Independent verification passed seven greeting cases per subfolder, six generated examples for B, five for C, plus three positive/negative cases for C's new helper. Its helper example file and README were also present. These were native agent conversations and file tools, separate from the earlier JavaScript transport harness.

### Selection persistence and evidence limits

After the completed turns, settings still showed Astra as Orchestrator and DeepSeek Flash as Executor. The native role menu still listed custom Astra, Terra and DeepSeek entries.

The source code and logs used here contain no #139. Existing authorization was reused, so this does not claim a new real OAuth registration. Raw logs, user conversations, private configuration, credential encryption state and vendor binaries are excluded. The published JSON contains only synthetic scenario results, selected model identifiers, sanitized timestamps and the original vendor binary hash.

## Account-recovery review follow-up

The automated review of #147 identified two recovery failures. Commit d35724c fixes both: reconnecting unreadable encrypted credentials omits the optional ID-token hint while preserving the saved client/subject binding; rejected or expired pending identity credentials can renew without returning their unverified access token. Replacement identity validation remains mandatory, including when a refresh omits a new ID token, and earliest-refresh timing never permits unverified access.

Six regression cases cover successful recovery, wrong-account rejection, missing/replaced identity, preserved token rotation and refresh-not-yet-available behavior. The account branch passed CI on Windows/Linux/macOS with 1,893 tests and three skipped. Transport 66358dc passed 1,910 tests/three skipped; settings 16abbc2 passed 1,913/three skipped. Builds passed; lint remains zero errors/88 baseline warnings.

The settings follow-up e099eea also labels the integration as an OpenAI preview directly in the connection UI. Native runtime evidence above was collected before these account-failure-path and notice changes; the failure paths are validated by isolated regression tests, without deliberately disrupting a real account.
