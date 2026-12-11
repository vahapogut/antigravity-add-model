/**
 * Parcheador quirúrgico de app.asar (método compatible con actualizaciones NSIS y antigravity-es).
 *
 * - Lee el header Chromium Pickle de app.asar.
 * - Reemplaza o inserta únicamente los archivos en `replacements` (Map<relPath, Buffer>).
 * - Elimina opcionalmente rutas o prefijos en `removals` (Set<relPath> o función predicado).
 * - Preserva byte-a-byte todos los archivos no modificados, symlinks y entradas `unpacked: true`
 *   sin tocar ni copiar `app.asar.unpacked` ni escribir archivos extra en `resources/`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';

export function computeAsarIntegrity(buf) {
  const blockSize = 4 * 1024 * 1024;
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  const blocks = [];
  if (buf.length === 0) {
    blocks.push(crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex'));
  } else {
    for (let offset = 0; offset < buf.length; offset += blockSize) {
      const slice = buf.subarray(offset, Math.min(offset + blockSize, buf.length));
      blocks.push(crypto.createHash('sha256').update(slice).digest('hex'));
    }
  }
  return { algorithm: 'SHA256', hash, blockSize, blocks };
}

export function readAsarHeader(fd) {
  const pre = Buffer.alloc(16);
  fs.readSync(fd, pre, 0, 16, 0);
  const headerPickleSize = pre.readUInt32LE(4);
  const jsonByteLength = pre.readUInt32LE(12);
  const headerDataOffset = 8 + headerPickleSize;
  const jsonBuf = Buffer.alloc(jsonByteLength);
  fs.readSync(fd, jsonBuf, 0, jsonByteLength, 16);
  const header = JSON.parse(jsonBuf.toString('utf8'));
  return { header, headerDataOffset };
}

export function readAsarFile(asarPath, relPath) {
  const normalized = relPath.replaceAll('\\', '/').replace(/^\/+/, '');
  const fd = fs.openSync(asarPath, 'r');
  try {
    const { header, headerDataOffset } = readAsarHeader(fd);
    let cur = header;
    for (const part of normalized.split('/')) {
      if (!cur || !cur.files || !(part in cur.files)) {
        throw new Error(`Archivo no encontrado en app.asar: ${normalized}`);
      }
      cur = cur.files[part];
    }
    if (cur.files) throw new Error(`La ruta es un directorio en app.asar: ${normalized}`);
    if (cur.unpacked) throw new Error(`La ruta está en app.asar.unpacked: ${normalized}`);
    const size = Number(cur.size);
    const offset = Number(cur.offset);
    const buf = Buffer.alloc(size);
    if (size > 0) fs.readSync(fd, buf, 0, size, headerDataOffset + offset);
    return buf;
  } finally {
    fs.closeSync(fd);
  }
}

function setNodeAtPath(root, relPath, meta) {
  const parts = relPath.split('/').filter(Boolean);
  let cur = root;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur.files) cur.files = {};
    if (!cur.files[parts[i]]) cur.files[parts[i]] = { files: {} };
    cur = cur.files[parts[i]];
  }
  if (!cur.files) cur.files = {};
  cur.files[parts[parts.length - 1]] = meta;
}

function pruneTree(node, shouldRemove, prefix = '') {
  if (!node || !node.files) return;
  for (const key of Object.keys(node.files)) {
    const rel = prefix ? `${prefix}/${key}` : key;
    const entry = node.files[key];
    if (shouldRemove(rel)) {
      delete node.files[key];
      continue;
    }
    if (entry.files) {
      pruneTree(entry, shouldRemove, rel);
      if (Object.keys(entry.files).length === 0 && shouldRemove(`${rel}/`)) {
        delete node.files[key];
      }
    }
  }
}

export function patchAsarSurgical(srcAsarPath, dstAsarPath, replacements, shouldRemove = null) {
  const normalizedReplacements = new Map();
  for (const [rel, buf] of replacements.entries()) {
    normalizedReplacements.set(
      rel.replaceAll('\\', '/').replace(/^\/+/, ''),
      Buffer.isBuffer(buf) ? buf : Buffer.from(buf, 'utf8'),
    );
  }

  const fd = fs.openSync(srcAsarPath, 'r');
  try {
    const { header, headerDataOffset } = readAsarHeader(fd);

    if (typeof shouldRemove === 'function') {
      pruneTree(header, shouldRemove);
    }

    for (const [relPath, buf] of normalizedReplacements.entries()) {
      setNodeAtPath(header, relPath, {
        size: buf.length,
        offset: '0',
        integrity: computeAsarIntegrity(buf),
      });
    }

    const chunks = [];
    let currentOffset = 0;

    function rebuildTree(node, prefix = '') {
      if (!node || !node.files) return;
      for (const key of Object.keys(node.files)) {
        const entry = node.files[key];
        const rel = prefix ? `${prefix}/${key}` : key;
        if (entry.files) {
          rebuildTree(entry, rel);
        } else if (entry.unpacked || entry.link) {
          // Preservar entrada unpacked o symlink sin alterar
        } else if (normalizedReplacements.has(rel)) {
          const buf = normalizedReplacements.get(rel);
          entry.size = buf.length;
          entry.offset = String(currentOffset);
          entry.integrity = computeAsarIntegrity(buf);
          chunks.push({ type: 'buf', buf });
          currentOffset += buf.length;
        } else {
          const oldOffset = Number(entry.offset);
          const size = Number(entry.size);
          entry.offset = String(currentOffset);
          chunks.push({ type: 'copy', oldOffset: headerDataOffset + oldOffset, size });
          currentOffset += size;
        }
      }
    }

    rebuildTree(header);

    const jsonBuf = Buffer.from(JSON.stringify(header), 'utf8');
    const padLen = (4 - (jsonBuf.length % 4)) % 4;
    const paddedJson = padLen ? Buffer.concat([jsonBuf, Buffer.alloc(padLen)]) : jsonBuf;

    // Formato Chromium Pickle de Electron ASAR
    const headerStringPickleSize = 4 + paddedJson.length;
    const headerPickleSize = 4 + headerStringPickleSize;
    const preamble = Buffer.alloc(16);
    preamble.writeUInt32LE(4, 0);
    preamble.writeUInt32LE(headerPickleSize, 4);
    preamble.writeUInt32LE(headerStringPickleSize, 8);
    preamble.writeUInt32LE(jsonBuf.length, 12);

    const outFd = fs.openSync(dstAsarPath, 'w');
    try {
      fs.writeSync(outFd, preamble);
      fs.writeSync(outFd, paddedJson);

      const copyBuf = Buffer.alloc(1024 * 1024);
      for (const item of chunks) {
        if (item.type === 'buf') {
          if (item.buf.length > 0) fs.writeSync(outFd, item.buf);
        } else {
          let remaining = item.size;
          let pos = item.oldOffset;
          while (remaining > 0) {
            const toRead = Math.min(remaining, copyBuf.length);
            const read = fs.readSync(fd, copyBuf, 0, toRead, pos);
            if (read <= 0) throw new Error('Lectura incompleta al copiar bloque de app.asar');
            fs.writeSync(outFd, copyBuf, 0, read);
            pos += read;
            remaining -= read;
          }
        }
      }
    } finally {
      fs.closeSync(outFd);
    }
  } finally {
    fs.closeSync(fd);
  }
}
