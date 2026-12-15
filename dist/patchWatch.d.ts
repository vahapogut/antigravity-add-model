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
export declare const PATCH_LOST_TITLE = "Antigravity was updated";
export declare const PATCH_LOST_BODY: string;
/** The JSON header of an asar archive, read without Electron's asar support. */
export declare function readAsarHeader(fs: ArchiveReader, file: string): string;
/** Whether an asar header contains the installed addon (dist/modelPatch/desktop.js). */
export declare function headerHasPatch(header: string): boolean;
/**
 * Checks the archive on a timer. A changed archive is read only after it stayed the
 * same for one more interval, so a package manager that is still writing it, or a
 * pacman hook that is about to re-apply the patch, does not cause a false notice.
 */
export declare function watchPatchedArchive(options: PatchWatchOptions): void;
/** Starts the watch for this Linux app's own app.asar. */
export declare function startPatchWatch(): void;
export {};
//# sourceMappingURL=patchWatch.d.ts.map