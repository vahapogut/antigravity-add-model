# External Orchestrator quota gate (desktop 2.40.1)

With both native roles pinned to external custom models, the desktop composer
can still disable Send because it checks the enclosing Google Orchestrator
option's exhausted quota. No generation request reaches the proxy in that case.
Native overflow cannot repair a rejection that happens before a request exists.

This adapter permits Send only when the effective local cascade configuration
identifies an enabled external custom planner and executor. It reads the
resolved per-conversation config, rather than global preferences or prompt text.
The native same-model collapse (one explicit planModel) is supported. Mixed,
official, remote and unidentified profiles retain the original predicate.

## Compatibility boundary

This is a native frontend adapter, not a stable vendor API. It fetches the
desktop's loopback `/main.js`, verifies its complete SHA-256 and expected
expression/binding, and serves a narrowly rewritten copy from the local proxy.
The requesting frame must have the same loopback origin as that script. Both
BrowserWindow and child WebContentsView requests use Electron's request metadata.
The vendor bundle and language-server binary on disk are never modified, and no
vendor bundle is distributed in the repository.

Only this verified 2.40.1 bundle is supported:

`a6b3efbc4b393dcf85219a31d66e27cedc233cfc83312e1e9765db76b4fb37e8`

Unknown hashes or bindings load the original script unchanged. A new vendor
build requires inspecting the actual effective configuration and quota predicate
again; do not add hashes just to suppress incompatibility.

The preload publishes only numeric IDs of enabled external models, refreshed
every two seconds with cached file metadata. Native Google Cloud Code account
routes are excluded. No credentials, prompts or model URLs enter this bridge.
Missing metadata/bridge support retains the native gate. Updates notify a
normal React external-store subscription; there are no fiber walks, service
wrappers, quota mutations or startCascade interceptions.

## Validation and limits

- Contract tests cover external pairs, same-model collapse, mixed/native pairs,
  unknown/disabled IDs, remote scope and incompatible vendor code.
- Model-action tests cover filtering and cache invalidation without exposing keys.
- Desktop tests cover requesting-origin checks and fallback to the original asset.
- On Windows 2.40.1 with exhausted baseline quota, a real native Orchestrator
  conversation planned with an external DeepSeek preset, handed execution to an
  external Muse Ember model, created and read one isolated temporary file, and
  returned the verified content. The proxy recorded both external model routes.

The native quota banner and icon still describe the Google option's quota; this
adapter changes only the erroneous Send decision. It neither replenishes Google
quota nor guarantees availability of an external provider. Background metadata
requests and explicitly official subagents can still use native Google services.
