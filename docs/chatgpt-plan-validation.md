# ChatGPT plan validation — 2026-12-20

This separates automated checks, clean-package deployment, live provider transport and native app behavior. **The full integration is not ready for merge yet.**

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

## Still required before ready

- Launch and exercise the complete native app with a clean profile/package and no #139.
- Verify actual native planner-to-executor handoff, not just the persistence of the selected pair. The preferred test pair is GPT-6.3-Astra plus DeepSeek Flash or Terra.
- Exercise two simultaneous native UI conversations and confirm tool behavior there. The concurrent provider-transport test above does not claim this.

Prior production observations on the private patched installation remain separate and do not satisfy these clean-native-app requirements. Keep the reference #145 and dependent work in draft until the evidence is complete.
