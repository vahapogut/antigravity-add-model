# Quota continuity in standalone 2.40 (proxy)

This change continues an existing native conversation with a configured custom model
when Google confirms that its quota is exhausted. It is the proxy half of #113; the
renderer adapter that exposes the settings and drives the native model picker is a
separate follow-up pull request.

## Scope

- Quota classification, reserve routing, the retry of the pending native inference
  through the existing custom translator, a log line and a Diagnostics entry.
- No renderer changes, no `__reactFiber$` access and no replacement of native
  services. Conversation identity and role come from the native request only.

## When the reserve activates

- Only on exhausted Google quota: HTTP 400, 403 or 429 classified by
  `classifyGoogleRateLimit` as `quota-exhausted`. Authentication errors, capacity
  failures, network errors, short rate limits and generic `RESOURCE_EXHAUSTED`
  responses do not activate it.
- Only after the Google account pool has given up. The proxy first runs the normal
  account failover; the reserve is used only when that pool cannot serve the request.
- The pending inference is retried once through the existing custom translator.
  Instructions, history, tool definitions and completed tool results are preserved.
- A partially emitted native response is forwarded unchanged. A quota error inside
  that response activates the reserve for the next native inference; emitted tool
  calls are never replayed.
- When the configured reserve is missing, disabled or unavailable, the original
  Google response is forwarded unchanged, including the original 429.

## Configuration

Preferences are stored in `native_fallback.json` beside `custom_models.json`
(`~/.gemini/antigravity` on this platform). Reserves are empty by default and nothing
is preselected; the user opts in explicitly. Example:

```json
{
  "version": 1,
  "enabled": true,
  "singleModelName": "models/openrouter/@preset/deepseek-flash",
  "orchestration": {
    "plannerModelName": "models/openrouter/@preset/deepseek-flash",
    "executorModelName": "models/openrouter/@preset/deepseek-flash"
  },
  "recoveryPolicy": "automatic"
}
```

Only enabled custom providers outside the native Google quota are eligible. Model
names reference existing saved models and never duplicate credentials.

## State and recovery

- Active conversation state is stored in `native_fallback_state.json` and survives
  restart. State is keyed by the native conversation identity from request labels.
- Automatic recovery uses Google's reset hint, or 30 minutes when none is supplied,
  and permits one official probe per conversation while concurrent calls remain on
  reserve. Manual policy keeps the reserve active until the user disables or resets it.
- Planner and executor roles use the structured `exit_plan_mode` and `enter_plan_mode`
  capabilities. Prompt text is never used to infer identity or role; ambiguous
  hand-off tools fail closed.

## Observability

- Log line: `[Proxy] Activating quota reserve after the account pool gave up: <model>`.
- Diagnostics: the retried request is recorded with `cause: "quota-reserve"` and the
  original native model name, so the switch is visible in the existing Diagnostics
  view without storing prompts or response text.

## Validation

Tests cover real HTTP quota fixtures, partial streamed tool output, role and subagent
routing, the pool-first ordering, the preserved original 429 when the reserve is
missing or disabled, concurrent recovery, restart persistence and proxy regressions.
Actual Google quota need not be consumed.
