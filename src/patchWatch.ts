/**
 * Linux package upgrades replace app.asar while Antigravity keeps running, which
 * removes the patch without any sign in the app (#115). This notices it and tells
 * the user once; it never stops, starts or patches anything.
 */
import * as path from 'node:path';
import { Notification } from 'electron';

export interface ArchiveStat {
  ino: number;
  size: number;
  mtimeMs: number;
}

interface ArchiveReader {
  statSync(file: string): ArchiveStat;
  openSync(file: string, flags: string): number;
  readSync(fd: number, buffer: Buffer, offset: number, length: number, position: number): number;
  closeSync(fd: number): void;
}

export interface PatchWatchOptions {
  archive: string;
  fs: ArchiveReader;
  notify(title: string, body: string): void;
  schedule(check: () => void, intervalMs: number): void;
  intervalMs?: number;
}

const HEADER_LIMIT = 64 * 1024 * 1024;
export const PATCH_LOST_TITLE = 'Antigravity was updated';
export const PATCH_LOST_BODY =
  'The custom model patch is no longer applied. Close Antigravity, run the installer again, ' +
  'then reopen Antigravity with the launch flags you normally use.';

/** The JSON header of an asar archive, read without Electron's asar support. */
export function readAsarHeader(fs: ArchiveReader, file: string): string {
  const fd = fs.openSync(file, 'r');
  try {
    // Two pickles: [4][header pickle size], then [payload size][string length][string].
    const prefix = Buffer.alloc(16);
    if (fs.readSync(fd, prefix, 0, 16, 0) !== 16) throw new Error('Incomplete asar header');
    const length = prefix.readUInt32LE(12);
    if (length > HEADER_LIMIT) throw new Error('asar header is too large');
    const header = Buffer.alloc(length);
    if (fs.readSync(fd, header, 0, length, 16) !== length) throw new Error('Incomplete asar header');
    return header.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/** Whether an asar header contains the installed addon (dist/modelPatch/desktop.js). */
export function headerHasPatch(header: string): boolean {
  try {
    return !!JSON.parse(header)?.files?.dist?.files?.modelPatch?.files?.['desktop.js'];
  } catch {
    return false;
  }
}

const same = (a: ArchiveStat, b: ArchiveStat) => a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;

/**
 * Checks the archive on a timer. A changed archive is read only after it stayed the
 * same for one more interval, so a package manager that is still writing it, or a
 * pacman hook that is about to re-apply the patch, does not cause a false notice.
 */
export function watchPatchedArchive(options: PatchWatchOptions): void {
  let known: ArchiveStat;
  try {
    known = options.fs.statSync(options.archive);
  } catch {
    return;
  }
  let pending: ArchiveStat | undefined;
  let notified = false;
  options.schedule(
    () => {
      if (notified) return;
      let current: ArchiveStat;
      try {
        current = options.fs.statSync(options.archive);
      } catch {
        pending = undefined;
        return;
      }
      if (same(current, known)) {
        pending = undefined;
        return;
      }
      if (!pending || !same(current, pending)) {
        pending = current;
        return;
      }
      let patched: boolean;
      try {
        patched = headerHasPatch(readAsarHeader(options.fs, options.archive));
      } catch {
        return;
      }
      known = current;
      pending = undefined;
      if (patched) return;
      notified = true;
      options.notify(PATCH_LOST_TITLE, PATCH_LOST_BODY);
    },
    options.intervalMs ?? 5 * 60_000,
  );
}

/** Starts the watch for this Linux app's own app.asar. */
export function startPatchWatch(): void {
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (process.platform !== 'linux' || !resources) return;
  // original-fs reads the file on disk; Electron's fs would read the archive it already opened.
  // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
  const fs = require('original-fs') as ArchiveReader;
  watchPatchedArchive({
    archive: path.join(resources, 'app.asar'),
    fs,
    notify: (title, body) => {
      if (Notification.isSupported()) new Notification({ title, body }).show();
    },
    schedule: (check, intervalMs) => {
      setInterval(check, intervalMs).unref();
    },
  });
}
