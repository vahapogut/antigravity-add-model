import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ Notification: class {} }));

import { headerHasPatch, PATCH_LOST_TITLE, readAsarHeader, watchPatchedArchive, type ArchiveStat } from '../patchWatch';

const patched = JSON.stringify({
  files: { dist: { files: { modelPatch: { files: { 'desktop.js': { size: 1 } } } } } },
});
const vendor = JSON.stringify({ files: { dist: { files: { 'main.js': { size: 1 } } } } });

/** An in-memory asar file: the pickled header followed by nothing else. */
function archive(header: string): Buffer {
  const text = Buffer.from(header);
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(text.length + 8, 4);
  prefix.writeUInt32LE(text.length + 4, 8);
  prefix.writeUInt32LE(text.length, 12);
  return Buffer.concat([prefix, text]);
}

function fakeDisk(initial: Buffer) {
  let bytes = initial;
  let stat: ArchiveStat = { ino: 1, size: bytes.length, mtimeMs: 1 };
  let missing = false;
  return {
    replace(next: Buffer, ino: number) {
      bytes = next;
      stat = { ino, size: next.length, mtimeMs: ino };
    },
    hide(value: boolean) {
      missing = value;
    },
    fs: {
      statSync: () => {
        if (missing) throw new Error('ENOENT');
        return stat;
      },
      openSync: () => 3,
      readSync: (_fd: number, buffer: Buffer, offset: number, length: number, position: number) =>
        bytes.copy(buffer, offset, position, position + length),
      closeSync: () => undefined,
    },
  };
}

function watch(disk: ReturnType<typeof fakeDisk>) {
  const notify = vi.fn();
  let check = () => {};
  watchPatchedArchive({
    archive: '/opt/antigravity/resources/app.asar',
    fs: disk.fs,
    notify,
    schedule: (fn) => (check = fn),
  });
  return { notify, tick: () => check() };
}

describe('Linux patch watch (#115)', () => {
  it('reads an asar header and finds the installed addon', () => {
    const disk = fakeDisk(archive(patched));
    expect(headerHasPatch(readAsarHeader(disk.fs, 'app.asar'))).toBe(true);
    expect(headerHasPatch(vendor)).toBe(false);
    expect(headerHasPatch('{not json')).toBe(false);
  });

  it('notifies once after an upgrade replaced the archive with an unpatched one', () => {
    const disk = fakeDisk(archive(patched));
    const { notify, tick } = watch(disk);
    tick();
    disk.replace(archive(vendor), 2);
    tick();
    expect(notify).not.toHaveBeenCalled();
    tick();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toBe(PATCH_LOST_TITLE);
    tick();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('stays quiet when the patch was re-applied before the archive settled', () => {
    const disk = fakeDisk(archive(patched));
    const { notify, tick } = watch(disk);
    disk.replace(archive(vendor), 2);
    tick();
    disk.replace(archive(patched), 3);
    tick();
    tick();
    expect(notify).not.toHaveBeenCalled();
  });

  it('waits while the archive is missing or unreadable', () => {
    const disk = fakeDisk(archive(patched));
    const { notify, tick } = watch(disk);
    disk.hide(true);
    tick();
    disk.hide(false);
    disk.replace(Buffer.from('short'), 2);
    tick();
    tick();
    expect(notify).not.toHaveBeenCalled();
  });
});
