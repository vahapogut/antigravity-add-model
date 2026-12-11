import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import log from 'electron-log';
import { expect, it } from 'vitest';

it('keeps test runs out of the real Antigravity log', () => {
  for (const logger of [log, createRequire(import.meta.url)('electron-log') as typeof log]) {
    expect(logger.transports.file.level).toBe(false);
    const file = logger.transports.file.getFile().path;
    expect(file.startsWith(path.join(os.homedir(), '.config'))).toBe(false);
    expect(path.dirname(file)).toBe(process.env.ANTIGRAVITY_ADDON_STATE_DIR);
  }
});
