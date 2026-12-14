"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.PATCH_LOST_BODY = exports.PATCH_LOST_TITLE = void 0;
exports.readAsarHeader = readAsarHeader;
exports.headerHasPatch = headerHasPatch;
exports.watchPatchedArchive = watchPatchedArchive;
exports.startPatchWatch = startPatchWatch;
/**
 * Linux package upgrades replace app.asar while Antigravity keeps running, which
 * removes the patch without any sign in the app (#115). This notices it and tells
 * the user once; it never stops, starts or patches anything.
 */
const path = __importStar(require("node:path"));
const electron_1 = require("electron");
const HEADER_LIMIT = 64 * 1024 * 1024;
exports.PATCH_LOST_TITLE = 'Antigravity was updated';
exports.PATCH_LOST_BODY = 'The custom model patch is no longer applied. Close Antigravity, run the installer again, ' +
    'then reopen Antigravity with the launch flags you normally use.';
/** The JSON header of an asar archive, read without Electron's asar support. */
function readAsarHeader(fs, file) {
    const fd = fs.openSync(file, 'r');
    try {
        // Two pickles: [4][header pickle size], then [payload size][string length][string].
        const prefix = Buffer.alloc(16);
        if (fs.readSync(fd, prefix, 0, 16, 0) !== 16)
            throw new Error('Incomplete asar header');
        const length = prefix.readUInt32LE(12);
        if (length > HEADER_LIMIT)
            throw new Error('asar header is too large');
        const header = Buffer.alloc(length);
        if (fs.readSync(fd, header, 0, length, 16) !== length)
            throw new Error('Incomplete asar header');
        return header.toString('utf8');
    }
    finally {
        fs.closeSync(fd);
    }
}
/** Whether an asar header contains the installed addon (dist/modelPatch/desktop.js). */
function headerHasPatch(header) {
    try {
        return !!JSON.parse(header)?.files?.dist?.files?.modelPatch?.files?.['desktop.js'];
    }
    catch {
        return false;
    }
}
const same = (a, b) => a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
/**
 * Checks the archive on a timer. A changed archive is read only after it stayed the
 * same for one more interval, so a package manager that is still writing it, or a
 * pacman hook that is about to re-apply the patch, does not cause a false notice.
 */
function watchPatchedArchive(options) {
    let known;
    try {
        known = options.fs.statSync(options.archive);
    }
    catch {
        return;
    }
    let pending;
    let notified = false;
    options.schedule(() => {
        if (notified)
            return;
        let current;
        try {
            current = options.fs.statSync(options.archive);
        }
        catch {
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
        let patched;
        try {
            patched = headerHasPatch(readAsarHeader(options.fs, options.archive));
        }
        catch {
            return;
        }
        known = current;
        pending = undefined;
        if (patched)
            return;
        notified = true;
        options.notify(exports.PATCH_LOST_TITLE, exports.PATCH_LOST_BODY);
    }, options.intervalMs ?? 5 * 60000);
}
/** Starts the watch for this Linux app's own app.asar. */
function startPatchWatch() {
    const resources = process.resourcesPath;
    if (process.platform !== 'linux' || !resources)
        return;
    // original-fs reads the file on disk; Electron's fs would read the archive it already opened.
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
    const fs = require('original-fs');
    watchPatchedArchive({
        archive: path.join(resources, 'app.asar'),
        fs,
        notify: (title, body) => {
            if (electron_1.Notification.isSupported())
                new electron_1.Notification({ title, body }).show();
        },
        schedule: (check, intervalMs) => {
            setInterval(check, intervalMs).unref();
        },
    });
}
//# sourceMappingURL=patchWatch.js.map