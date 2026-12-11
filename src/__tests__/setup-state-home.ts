import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import log from 'electron-log';
import { afterAll } from 'vitest';

// The installer keeps restore data in a per-user directory. Tests must never write there:
// every test file gets its own temporary directory instead.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-addon-state-'));
process.env.ANTIGRAVITY_ADDON_STATE_DIR = home;

// Outside Electron, electron-log writes to the real app's log (~/.config/Antigravity/logs/main.log
// on Linux), so fixture requests and simulated port conflicts would show up in a user's logs.
// The compiled service loaded through require() gets Node's own copy of the module, not Vitest's.
for (const logger of [log, createRequire(import.meta.url)('electron-log') as typeof log]) {
  logger.transports.file.level = false;
  logger.transports.file.resolvePathFn = () => path.join(home, 'main.log');
}
// Child processes, such as the detached standalone service, load their own electron-log, which
// derives the same path from these variables on Linux and Windows.
process.env.XDG_CONFIG_HOME = home;
process.env.APPDATA = home;

afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true });
});
