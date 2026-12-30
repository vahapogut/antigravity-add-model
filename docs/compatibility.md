# Compatibility and recovery

## Desktop agent and VS Code-based IDE are different applications

This patch targets the standalone Electron desktop agent: `Resources/app.asar`
with a `dist/main.js` entry point and `dist/preload.js`. The installer preserves
the installed application's runtime and adds custom-model modules under
`dist/modelPatch`. It validates three integration hooks before changing files:
desktop startup, language-server endpoint arguments, and the preload addon.
An unfamiliar runtime fails preflight with `UNSUPPORTED_RUNTIME`.

The separate Antigravity IDE uses an unpacked `Resources/app/out` tree (or an
archive with an `out/main.js` entry point), a VS Code workbench, and a different
language-server integration. Copying this project's `dist` directory into it
does not load the proxy or add a settings dashboard. The installer detects that
layout and exits with `NOT_SUPPORTED` before modifying application files.
Use the separate [IDE adapter](ide.md): it validates the IDE's declared
`jetski.cloudCodeUrl` setting or the verified 2.5.5 core implementation, backs up and changes user settings, and
launches an owned Node proxy before the IDE. It includes a local web model manager.
Windows IDE 2.5.5 was verified with real sign-in, native model selection and a
streamed chat response through a local OpenAI-compatible provider. This does not
establish GUI compatibility for other versions or platforms, including macOS
IDE 2.1.1 reported in [Issue #2](https://github.com/vahapogut/antigravity-add-model/issues/2).

| Installation | Current behavior |
| --- | --- |
| Standalone Electron `app.asar`, entry `dist/main.js` | Validated runtime hooks; vendor APIs, certificate handling, updater and window code are retained |
| Standalone Windows app connected to WSL | Vendor WSL behavior is retained; custom-model proxy routing applies only to local sessions |
| Unpacked IDE `app/out` with a declared endpoint setting, verified 2.5.5 core, or verified 2.6.0 hub launcher | Separate `ide:apply`/`ide:launch` adapter. Windows 2.5.5 live chat is verified. Windows 2.6.0 is recognized by commit `9e3a5da5…` and passes the loopback proxy to the `agy` hub as `CLOUD_CODE_URL`, so the native models stay next to saved ones (this route is not yet confirmed live on Windows); restart the IDE after apply, and re-run apply after updating from a version that used `AGY_LLM_GATEWAY_URL` (#46). macOS (same commit) and Linux (`895a0667…`, `/opt/antigravity-ide`) 2.6.0 are recognized but not yet confirmed end to end. Linux 2.9.0 (`0218207…`) keeps the hub contract with a rebuilt launcher environment literal and goes through the same apply/restore flow; preflight, apply and restore were exercised on it, and the native picker, model selection and a streamed chat reply were confirmed live. The Windows 2.9.0 build has the same commit and was confirmed live on Windows 10 (#102). Windows 2.10.0 (`e7125479…`) keeps the 2.9.0 launcher literal; apply, restore, the native picker, chat and an agentic task were confirmed live on Windows 10 and 11 (#104, #105) |
| Google Antigravity extension for VS Code (`google.google-antigravity`) | No adapter or file changes: start the proxy, then start VS Code with `CLOUD_CODE_URL` pointing at it. Based on inspecting extension 1.11.0; not yet confirmed end to end. See [VS Code extension](vscode.md) |
| Archived IDE with an `out/main.js` entry point | Unsupported; refused without changing the application |
| Missing or unrecognized application layout | Explicit error; no success message |

A matching layout and version number are not a guarantee of compatibility with
every future Antigravity release. CI uses controlled Electron mocks and synthetic
ASAR packages; it does not log in to Google. CI includes macOS for filesystem
behavior, not proof of macOS IDE model generation, signing, or UI support.

## Standalone 2.32 to 2.35 shared language-server defaults

Since 2.32 the standalone app no longer keeps the endpoint flags in
`dist/languageServer.js`. Before this change the installer refused these
versions with `UNSUPPORTED_RUNTIME: dist/languageServer.js: spread arguments
are not a recognized startup layout`, and no files were changed.

There are two variants of the layout:

- 2.32 and 2.33 call `baseLsArgs` with four options and list `--csrf_token`
  as two plain entries.
- 2.34 and later call it with three options. The CSRF flag is a conditional
  spread, the token travels in the environment, and the host-bridge token is
  read from stdin.

Both are recognized by the same checks, and automated fixtures cover both. The
2.32/2.33 variant was confirmed on real installations of 2.32.1 and 2.33.0
with an earlier adapter (pull request #57); the adapter in this release has
been run against a real 2.35.2 archive only, as described below.

The Windows standalone 2.35.2 launcher builds its arguments with
`...(0, lsDefaults_1.baseLsArgs)(...)` from `dist/lsDefaults.js`, rather than
keeping the API endpoint literals in `dist/languageServer.js`. The installer
recognizes this layout by inspecting the import, helper, exported HTTPS
defaults and optional CSRF argument spread without executing vendor code.
Unknown spreads, endpoint overrides and altered helper layouts are refused.

Only the local startup argument array is redirected to the proxy. The shared
module is left byte-for-byte intact, so other launchers and WSL keep the vendor
defaults. Environment-based CSRF authentication and host-bridge tokens passed
through stdin remain in the original vendor startup code.

On 2026-11-27, read-only preflight passed against an installed Windows 2.35.2
archive (SHA-256 `e057115571cf5085406d20f2427a5afac272b712ec84332c7157da0113d4b2d0`).
The planned language-server code was exercised with stubbed process creation in
both local and WSL modes, checking endpoints, environment authentication and
stdin tokens. A separate copy of that real archive and its unpacked dependencies
passed deployment, reapplication and byte-identical restoration. The installed
archive, unpacked files and language-server binary were unchanged.

After deployment to the installed application on the same date, the tester
confirmed successful use through the native UI and reported that a request to
exercise the agent's tools completed without observed errors. This is a manual
user report; the exact provider/model, tool inventory and per-tool transcript
were not recorded, so it does not establish exhaustive tool coverage or
compatibility with every model.

The automated startup harness itself uses stubbed process creation; it does not
launch a real language-server process. Automated ASAR fixtures cover this layout
alongside the older inline-endpoint layout. Live WSL behavior, other operating
systems and other application versions were not tested in this verification.

Standalone 2.40 adds a second conditional spread in `baseLsArgs`: an optional
`--http_server_port` flag guarded by `opts.httpServerPort !== undefined`, with
the value wrapped in `String(...)`, before the CSRF spread. The installer
recognizes that exact shape alongside the CSRF spread and still refuses any
other spread. This was verified on a real Windows standalone 2.40.0
installation on 2026-12-11: preflight and deployment passed, the recognized
language-server endpoint patch was applied, a local OpenAI-compatible model
appeared in the native picker, answered in chat, and completed a small agent
file task. The shared defaults module itself remains byte-for-byte intact.

## Standalone 2.43 separate Models and Usage screens

Antigravity 2.43 replaced **Settings > Models & Usage** with two screens,
**Models** and **Usage**, and translates their titles into the display
language. The installer accepted 2.43.1 as before, but the addon looked for the
old English title, so **Custom Models** did not appear in any language, and the
search box of the model picker was missing outside English.

The addon now recognizes these screens by the application's own element IDs:

- **Custom Models** is on **Settings > Models**. If the application hides that
  screen for your account, the controls are on **Settings > Usage**.
- **Models** also works in a narrow window, where the settings sidebar is hidden.
  On **Usage** the addon has to see the sidebar once after the application
  starts; if the controls are missing there, widen the window.
- The model picker has its search box in every display language.
- After you add, change or delete a model, the picker reloads its list the next
  time you open it.

Older layouts keep the previous lookup.

Checked on Windows with the standalone 2.43.1 application in English and
Turkish: the controls on **Models**, a search in the settings, adding and
deleting a model, the picker's search box and its list reloading without a
restart, and a chat reply from a model on OpenRouter. These checks used a build
from before the last fixes in #153 and before #152 was merged. Those changes, the
**Usage** fallback and the narrow window are covered by automated tests only.

## Black screen after an update

[Issue #1](https://github.com/vahapogut/antigravity-add-model/issues/1) reports
startup failures on newer desktop builds, including a recurrence in
[2.17.0](https://github.com/vahapogut/antigravity-add-model/issues/1#issuecomment-5874214374).
The old installer replaced the complete desktop runtime with this repository's
older copy. The official 2.17.0 package adds a `wsl` renderer bridge and changes
local language-server certificate handling. Replacing its preload/main/server
files loses those changes and can prevent the UI from starting. In an isolated
Windows test using the official 2.17.0 executable and language server, the old
overlay reproduced `ERR_CERT_AUTHORITY_INVALID` / main-frame load error `-202`;
both the pristine vendor runtime and the new additive patch loaded the local UI
successfully under the same conditions. The patched run started its proxy without
certificate, main-frame load, or preload errors. The test used an isolated profile,
blocked external traffic, and disabled update installation, protocol registration,
and external browser opening in its harness. It did not sign in to Google or
verify authenticated model listing/generation. The official Linux 2.17.0 archive
also passed runtime-hook validation; Linux/macOS GUI launches were not tested.

Deployment now retains the vendor preload (including every exposed bridge), IPC
handlers, WSL and host-bridge integration, certificate policy, updater, and window
settings. The custom UI is appended in its own scope without re-exposing vendor
globals; proxy startup and endpoint changes are inserted only at validated hooks.
The local proxy is bypassed in WSL sessions, where Windows loopback is not a
reliable route to the host from the Linux server. Custom-model generation in WSL
is not supported by this patch.

The earlier
[contribution #3](https://github.com/vahapogut/antigravity-add-model/pull/3), by
Beshoy-Sorial, identifies a missing `electronUpdater.getState()` call in 2.12.2.
Those legacy compatibility sources remain in the repository, but the installer
now uses the APIs shipped with the installed application instead of replacing them.

The model-response wrappers leave protocol-framed/non-JSON responses unchanged
and preserve XHR event ordering. These wrappers run in an Electron preload; they
are not evidence that the separate VS Code workbench is supported.

Older deploy scripts reused `app.asar.backup` indefinitely, even after an upstream
update. That could reinstall an old archive alongside newer external resources
and language-server binaries. Deployment now starts from the current archive,
preserves vendor files, builds and verifies a candidate before replacement,
and restores the previous files if a replacement fails. Legacy `.backup` and
`.bak` files are not automatically restored.

## Install, check, and restore

Use Node.js **22.12.0 or newer** (required by the pinned ASAR tool), then:

```sh
npm ci --ignore-scripts
npm run build
node scripts/deploy.mjs --check
```

Quit the standalone app and its language server before deployment. The installer
does not terminate processes, launch applications, or disable automatic updates.
All platform wrappers accept the same arguments:

```powershell
# Windows
.\deploy.ps1 --check --patch-language-server
.\deploy.ps1 --patch-language-server
```

```sh
# macOS standalone desktop agent
bash deploy.sh --check --resources "/Applications/Antigravity.app"
bash deploy.sh --resources "/Applications/Antigravity.app"

# Linux
bash deploy_linux.sh --check --resources /opt/antigravity/resources
bash deploy_linux.sh --resources /opt/antigravity/resources
```

`--resources` accepts a Resources directory, an installation root, or a macOS
`.app` directory. `--check` performs preflight only. Reopen the application
manually after a successful deployment.

The installer keeps version/fingerprint-specific restore data (a manifest and a
copy of the original files) outside the installation, in a per-user directory:

| System | Directory |
|---|---|
| Windows | `%LOCALAPPDATA%\antigravity-add-model\deployments\<id>` |
| macOS | `~/Library/Application Support/antigravity-add-model/deployments/<id>` |
| Linux | `${XDG_STATE_HOME:-~/.local/state}/antigravity-add-model/deployments/<id>` |

`<id>` is derived from the resources path, so each installation has its own
directory. `ANTIGRAVITY_ADDON_STATE_DIR` replaces the per-user directory.

A system-wide Linux installation such as `/opt/antigravity` belongs to root, so
the installer runs through `sudo`, and the per-user directory is then root's
(`/root/.local/state/...` on distributions where `sudo` resets `HOME`). Run
`--check`, `--restore` and the update preflight through `sudo` as well, or pass
the same `ANTIGRAVITY_ADDON_STATE_DIR` to every run
(`sudo env ANTIGRAVITY_ADDON_STATE_DIR=/path bash deploy_linux.sh ...`).
Otherwise a later run finds no restore data and reports the app as already
patched.

### Re-apply the patch after a Linux package upgrade

A package upgrade (for example `pacman -Syu`) replaces `resources/` and removes
the patch. While Antigravity keeps running, the addon checks its `app.asar` every
five minutes and shows a notification once if the file was replaced by one
without the patch. It does not stop, start or patch anything itself.

To re-apply the patch automatically, use the pacman hook template in
[`scripts/linux/antigravity-add-model.hook`](../scripts/linux/antigravity-add-model.hook):

1. Build the checkout once (`npm ci --ignore-scripts && npm run build`). The
   hook runs `deploy_linux.sh` from it, so keep it in place and update and
   rebuild it as usual.
2. Edit the template: the package name in `Target`, the checkout path, the
   `--resources` path, and `ANTIGRAVITY_ADDON_STATE_DIR`. Use the same state
   directory for your manual `sudo` runs, as described above.
3. Copy it to `/etc/pacman.d/hooks/antigravity-add-model.hook`.

The hook runs as root, so `node` must be on root's `PATH` (a system Node.js
package, not one installed per user with a version manager). If it is not, put
the full path in `Exec`, for example
`/usr/bin/env PATH=/opt/node/bin:/usr/bin ANTIGRAVITY_ADDON_STATE_DIR=... /usr/bin/bash ...`.
Other package managers have similar post-install hooks (for example apt's
`DPkg::Post-Invoke` in `/etc/apt/apt.conf.d/`); they can run the same command.

After an upgrade, restart Antigravity yourself. If you normally start it with
extra flags, such as `--remote-debugging-port=0` for a companion plugin, reopen
it with the same flags; plugins that depend on them fail silently otherwise. To
see the flags of a running instance before you close it, run
`tr '\0' ' ' < /proc/$(pgrep -o -f antigravity)/cmdline`.

Versions up to 2.0.x kept this data inside the installation, in
`resources/.antigravity-model-patch`. A full copy of the app in there made the
Windows updater fail with "Could not close Antigravity" on paths longer than
260 characters, and restoring did not remove it (issue #66). The installer
still reads that directory. The next deployment moves it out, and a restore
removes it. A successful restore also removes the per-user restore data, and a
new deployment keeps only the backup of the version that is installed. After an
app update the old restore data no longer blocks `update:check`; the next
deployment replaces it.

To undo the last deployment:

```sh
node scripts/deploy.mjs --restore --resources "/path/to/Resources"
```

Restore refuses to overwrite application files that changed after deployment,
including an upstream update. It does not restore an arbitrary old release over
the new one. Keep the restore data until you have verified the patched app.
If a previous installer already mixed incompatible versions, reinstall a clean
vendor build first; this installer cannot infer which old backup was pristine.
When upgrading from the transactional overlay installer, a matching manifest and
SHA-256-verified original backup let this installer recover the correct vendor
runtime automatically. Repeat installation always starts from that same verified
original, so hooks do not accumulate. An old overlay without a valid restore point
requires a clean vendor reinstall; arbitrary `.backup` files are never guessed.

After an upstream update, run `--check` again and rebuild before redeploying.
Report a new failure with the desktop/IDE distinction, app version, OS, installer
output, and first application error. Do not include API keys or auth headers.

### macOS: patch a separate copy instead of the signed app

Patching `/Applications/Antigravity.app` in place invalidates its code
signature, so macOS may report the app as damaged. `deploy.mjs` still patches in
place and prints a warning when the target is a macOS `.app`. As an opt-in
alternative, build a patched copy and leave the official app untouched:

```sh
npm run build
npm run mac:clone
# optional: npm run mac:clone -- --source "/path/Antigravity.app" --target "/path/Copy.app"
```

The command copies the app to `~/Applications/Antigravity (add-model).app`,
gives the copy its own `CFBundleIdentifier` (the original plus `.addmodel`) and
its own user data folder, applies the same patch to the copy only, updates
`ElectronAsarIntegrity` in `Info.plist` to the patched `app.asar` header hash,
re-signs every nested bundle and Mach-O file ad hoc from the inside out with its
original entitlements, and runs `codesign --verify --deep --strict` on the
result. The official app is only read: the command refuses a destination that
is, or resolves (including through symlinks) into, the official bundle, and it
only replaces an existing destination that an earlier run created. Run it again
after an official update to rebuild the copy.

The copy is signed locally (ad hoc). It carries neither Google's signature nor
notarization.

Verified on macOS 15.7 (arm64) with official Antigravity 2.29.0: clone build,
`codesign --verify --deep --strict` passing on the clone, and launching and using
the clone.

Not verified: how the official updater behaves inside the clone, Intel Macs, and
other Antigravity versions. Automated tests replace `codesign` and the plist
tools, so they cover the copy, `Info.plist` and hash logic on every platform but
not real signing.

## Windows installer asks to close Antigravity

First identify the product: **Antigravity IDE** and the **standalone desktop
agent** use different installations. The IDE adapter changes its managed user
setting; the standalone addon changes verified application files. A request to
close the application alone does not prove that a modified file caused the
installer failure. See [issue #22](https://github.com/vahapogut/antigravity-add-model/issues/22).

Update this repository, install dependencies if needed, and inspect the exact
installation you intend to update:

```powershell
node scripts/update-preflight.mjs check --resources "C:\path\to\Antigravity\resources" --json
```

This read-only check verifies managed restore data and lists matching Windows
process IDs, names and executable paths. It also reports other Antigravity
installations and processes whose executable identity could not be checked.
For IDE installations, it reads the actual mutex name from vendor metadata and
checks the application, setup and update-readiness mutexes in the current
Windows session. This also detects a setup process running from a temporary
directory that would not appear in the application process list. The probe only
opens existing handles for inspection; it never creates or releases a mutex.
It does not inspect every Windows file lock or guarantee that an installer will
succeed. Close the application and its language server normally, and finish or
cancel any existing installer before preparing the same installation:

```powershell
node scripts/update-preflight.mjs prepare --resources "C:\path\to\Antigravity\resources"
```

The equivalent npm commands are `npm run update:check -- ...` and
`npm run update:prepare -- ...`. In PowerShell, use `npm.cmd` or the direct
`node` commands above if `npm.ps1` consumes the option separator.

For an IDE using a non-default profile, add `--settings "C:\path\to\User\settings.json"`
to both commands. If the owned proxy uses a custom data directory, also add
`--data-dir "C:\path\to\proxy-data"`. Use the same paths you supplied to `ide:apply`
and `ide:launch`; do not select a different profile just to bypass a conflict.

Preparation restores only verified managed changes, stops the authenticated
owned proxy, and preserves saved models and credentials. It refuses active or
unverifiable process/mutex blockers, changed installations and invalid backups.
It checks processes and mutexes again after backup verification, immediately
before restoration, so an application restarted during inspection is caught. It
does not kill processes, disable the updater, run the installer, or overwrite
a partially updated installation with an old archive. Automatic preparation
requires Windows process inspection and, for the IDE, mutex inspection; a failed
inspection leaves files alone.

Proxy shutdown drains connections for up to 1.5 seconds by default, then closes
unfinished client and upstream connections owned by the proxy. The legacy desktop runtime signals
its language server while the proxy drains, preventing an unfinished language
server request from holding quit open, and cancels startup if quit arrives before
the language server launches. If `proxy:stop` cannot authenticate the
service but its recorded process or run-lock process is still alive or cannot
be inspected, it now reports an error instead of claiming the service stopped.
After authenticated shutdown, it also waits for the recorded process to exit.
That error does not authorize killing an unrelated process or deleting its lock.

Run the official installer manually after successful preparation. Rebuild and
recheck compatibility before applying the addon to the new version. If the
installer still fails, report the product, current/target versions, installer
filename, installation method, diagnostic output and exact installer error/log.
Redact personal paths and credentials. The reporter's persistent failure after
a Windows restart has not been reproduced; the verified shutdown and diagnostic
fixes below do not establish that failure's cause.

Live Windows validation on **2026-10-15** used an isolated official IDE 2.5.5
profile. Inspection identified its running processes; after the IDE was closed,
preparation restored its managed endpoint setting and stopped the production
owned proxy. A follow-up used the signed official IDE 2.5.5 installer without
installing anything: with an isolated IDE process running, setup displayed the
close-application warning; after that test process exited, setup advanced to the
license screen. While only setup remained open, the previous preflight reported
ready with an empty application process list, but the new preflight detected the
setup mutex and refused preparation without changes. After canceling setup, all
three mutexes were absent and inspection passed. The updated preparation command
also restored the isolated IDE settings and stopped the production proxy with an
incomplete authenticated request open; saved model data was preserved and the
recorded proxy process had exited. This checks the installer gate and addon
recovery, not a complete version upgrade. Regression tests also cover unfinished TCP
requests, a process restarting during inspection, unresponsive service records,
standalone ASAR restoration, damaged backups, and unrelated listeners.

## Optional Windows language-server endpoint patch

Some standalone Windows builds bypass the configurable API server for model-list
requests. Their existing fixed-length endpoint replacement is available explicitly:

```powershell
.\deploy.ps1 --check --patch-language-server
.\deploy.ps1 --patch-language-server
```

This option is restricted to the recognized `resources/bin/language_server.exe`
endpoint and participates in backup/rollback. Unknown binary contents cause an
error instead of a guessed offset. It is not a macOS or IDE binary patch.
The modified binary requires port **50999**. An archive marker makes the proxy
fail clearly if that port is occupied instead of silently choosing a different
port that the binary cannot use. Normal unpatched operation retains dynamic-port
fallback. Language-server restarts reuse the existing proxy listener; concurrent
starts and shutdowns are coordinated so a restart does not collide with its own port.

The [verified Windows 10 / standalone Antigravity 2.0.6 case](verification-windows-native-picker.md) records the observed Language Server bypass, post-patch log signatures, and the limits of that single-machine validation.

## Custom models fail in API-project usage mode

Antigravity can serve models through a personal Google Cloud or AI Studio project instead of a Google account subscription (the usage mode chosen during onboarding). In that mode the app sends generation requests directly to `aiplatform.googleapis.com` and not through the Cloud Code endpoints that the addon redirects. The model list still passes through the local proxy, so custom models appear in the picker, but sending a message to one fails with:

```
Could not determine Vertex model ID
```

Native Gemini models keep working in that mode. Custom models need the Google account (Cloud Code) usage mode; switch back to it in Antigravity's settings to use them. The addon does not intercept `aiplatform.googleapis.com` (issue #86).

## Gateway mode does not use the addon

Antigravity 2.15.0 and later has its own [gateway mode](../README.md#antigravitys-own-gateway-mode), which sends every model request to the address in `gateway.url`. Those requests do not go through the Cloud Code endpoints that the addon redirects, so models saved in the addon are not available while gateway mode is on.

To go back to the addon, set `gateway.enabled` to `false` in `~/.gemini/config/config.json`, remove any `AGY_LLM_GATEWAY_*` environment variables, restart Antigravity, and sign in with your Google account. This follows Google's documentation; gateway mode and the addon have not been tested on the same installation.

## Provider 403/404 errors are a separate problem

The `UNSUPPORTED_LOCATION` response in issue #1 is a Google account/service
eligibility decision. Replacing a preload or repeatedly reinstalling the patch
does not change it. Check the provider's supported locations and account access.
A 404 needs the configured API URL and model/route availability checked.

The connection-test button requests the provider's model list with the saved
credentials and custom headers. It reports 401, 403, 404, 405, 429 and server
failures as unsuccessful, and checks whether the selected model is advertised.
An endpoint without a model-list API may still support generation; configure it
manually if necessary. A successful listing does not prove that model generation
will work or that the account has sufficient quota. For Google Cloud Code, the
account editor also offers an explicit authorization/quota check.

## Local proxy trust boundary

Both the desktop proxy and the IDE service bind to loopback and validate the
request's Host and browser Origin before routing. Native callers can use
`localhost:<proxy-port>` or `127.0.0.1:<proxy-port>` without an Origin header.
Browser callers must use the proxy's own local origin; the standalone desktop
also permits its registered, currently running language-server origin. Other
origins, including `null`, are rejected. The IDE service does not inherit the
desktop language-server exception. A port change invalidates the old LS origin.

Desktop `GetAvailableModels` forwarding accepts only the app's active local
language-server port and known model-list RPC paths. The self-signed TLS
exception is restricted to that target. The caller cannot choose another
remote service or a different local port through `?ls=`.

Incoming Google authorization is attached to non-image file downloads only for
HTTPS `googleapis.com` or its subdomains on the default HTTPS port. Redirects
are not followed. Image inputs keep their existing credential-free handling.

These checks protect the local service from foreign browser origins; they are
not authentication of every process on the same computer. Local native callers
remain trusted. IDE management and MCP endpoints additionally require the owned
service token. Use the [authenticated gateway](../gateway/README.md#remote-access)
for remote access rather than exposing the local proxy.

Credential-store diagnostics use `electron-log` directly, including in the
addon loaded by the preserved vendor runtime. Failures use fixed messages and
omit raw exceptions, tokens and ciphertext. The standalone installer copies
only the runtime JavaScript allowlist into the addon directory; repository
source maps and unrelated build files are not packaged into the addon.
