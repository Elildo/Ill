// Lightweight native ZIP archive builder (Store method + CRC32) for bundling multi-artboard exports & project backups

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function createZipBlob(entries) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const fileBytes = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
    const crc = crc32(fileBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, fileBytes.length, true);
    lv.setUint32(22, fileBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, fileBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, fileBytes.length, true);
    cv.setUint32(24, fileBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + fileBytes.length;
  }

  let centralSize = 0;
  centralParts.forEach((p) => (centralSize += p.length));

  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const blobParts = [...localParts, ...centralParts, endRecord].map((u8) => u8.buffer);
  return new Blob(blobParts, { type: 'application/zip' });
}

const CUSTOM_BINARY_EXTENSIONS = new Set(['.illustra', '.illayer', '.ilpat']);

const EXTENSION_MIME_MAP = {
  '.illustra': 'application/octet-stream',
  '.illayer': 'application/octet-stream',
  '.ilpat': 'application/octet-stream',
  '.json': 'application/json;charset=utf-8',
  '.illg': 'application/json;charset=utf-8',
  '.xml': 'application/xml;charset=utf-8',
  '.svg': 'image/svg+xml;charset=utf-8',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.html': 'text/html;charset=utf-8',
  '.htm': 'text/html;charset=utf-8',
  '.css': 'text/css;charset=utf-8',
  '.js': 'application/javascript;charset=utf-8',
  '.mjs': 'application/javascript;charset=utf-8',
  '.txt': 'text/plain;charset=utf-8',
};

function getLowerExtension(filename) {
  const str = String(filename || '');
  const dot = str.lastIndexOf('.');
  if (dot < 0 || dot === str.length - 1) return '';
  return str.slice(dot).toLowerCase();
}

export function sanitizeDownloadFilename(filename, fallback = 'arquivo') {
  const raw = String(filename || '').trim();
  if (!raw) return fallback;
  const dot = raw.lastIndexOf('.');
  const hasExt = dot > 0 && dot < raw.length - 1;
  const baseRaw = hasExt ? raw.slice(0, dot) : raw;
  const extRaw = hasExt ? raw.slice(dot).replace(/[^a-zA-Z0-9._-]/g, '') : '';
  const cleanBase = baseRaw
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
  return `${cleanBase || fallback}${extRaw}`;
}

export function inferMimeTypeFromFilename(filename) {
  const ext = getLowerExtension(filename);
  return EXTENSION_MIME_MAP[ext] || 'application/octet-stream';
}

export function triggerDownload(blob, filename, mimeType = null) {
  const safeName = sanitizeDownloadFilename(filename);
  const ext = getLowerExtension(safeName);
  const isCustomBinary = CUSTOM_BINARY_EXTENSIONS.has(ext);
  const resolvedMime = isCustomBinary
    ? 'application/octet-stream'
    : (mimeType || inferMimeTypeFromFilename(safeName));

  let realBlob;
  if (typeof blob === 'string') {
    realBlob = new Blob([blob], { type: resolvedMime });
  } else if (blob instanceof Blob) {
    // Re-wrap custom extensions when a Blob was created with text/plain or application/json
    // so Chromium/Android Download Manager never rewrites .illustra -> .txt or .ilpat -> .json.
    realBlob = isCustomBinary && blob.type !== 'application/octet-stream'
      ? new Blob([blob], { type: 'application/octet-stream' })
      : blob;
  } else {
    realBlob = new Blob([blob], { type: resolvedMime });
  }

  const url = URL.createObjectURL(realBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.setAttribute('download', safeName);
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
