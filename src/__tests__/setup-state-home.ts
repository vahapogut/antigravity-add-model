import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

// The installer keeps restore data in a per-user directory. Tests must never write there:
// every test file gets its own temporary directory instead.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-addon-state-'));
process.env.ANTIGRAVITY_ADDON_STATE_DIR = home;

afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true });
});
