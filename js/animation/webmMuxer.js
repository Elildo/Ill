/**
 * Minimal pure-JavaScript EBML / WebM muxer for WebCodecs VideoEncoder output.
 * Produces spec-compliant WebM files with exact millisecond Duration metadata,
 * monotonic Cluster/SimpleBlock timestamps, and Cues for instant seeking.
 */

const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function encodeUtf8(str) {
  if (textEncoder) return textEncoder.encode(String(str));
  const s = String(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0x7f;
  return out;
}

function concatBytes(parts) {
  let total = 0;
  for (let i = 0; i < parts.length; i++) total += parts[i].length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], offset);
    offset += parts[i].length;
  }
  return out;
}

/**
 * Encodes an EBML variable-size integer (VINT) for element data sizes.
 * Avoids the reserved all-ones value ("unknown size").
 */
export function encodeEbmlSize(value) {
  const n = Math.max(0, Math.floor(Number(value) || 0));
  if (n < 0x7f) {
    return new Uint8Array([0x80 | n]);
  }
  if (n < 0x3fff) {
    return new Uint8Array([0x40 | (n >> 8), n & 0xff]);
  }
  if (n < 0x1fffff) {
    return new Uint8Array([0x20 | (n >> 16), (n >> 8) & 0xff, n & 0xff]);
  }
  if (n < 0x0fffffff) {
    return new Uint8Array([
      0x10 | (n >> 24),
      (n >> 16) & 0xff,
      (n >> 8) & 0xff,
      n & 0xff,
    ]);
  }
  // 8-byte VINT (supports up to 2^56 - 2, safely handles JS safe integers)
  const hi = Math.floor(n / 0x100000000);
  const lo = n >>> 0;
  return new Uint8Array([
    0x01,
    (hi >>> 16) & 0xff,
    (hi >>> 8) & 0xff,
    hi & 0xff,
    (lo >>> 24) & 0xff,
    (lo >>> 16) & 0xff,
    (lo >>> 8) & 0xff,
    lo & 0xff,
  ]);
}

function uintBytes(value) {
  const n = Math.max(0, Math.floor(Number(value) || 0));
  if (n === 0) return new Uint8Array([0]);
  const bytes = [];
  let cur = n;
  while (cur > 0) {
    bytes.push(cur & 0xff);
    cur = Math.floor(cur / 256);
  }
  bytes.reverse();
  return new Uint8Array(bytes);
}

function float64Bytes(value) {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setFloat64(0, Number(value) || 0, false);
  return new Uint8Array(buf);
}

function idBytes(id) {
  if (id <= 0xff) return new Uint8Array([id]);
  if (id <= 0xffff) return new Uint8Array([(id >> 8) & 0xff, id & 0xff]);
  if (id <= 0xffffff) return new Uint8Array([(id >> 16) & 0xff, (id >> 8) & 0xff, id & 0xff]);
  return new Uint8Array([(id >>> 24) & 0xff, (id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff]);
}

function ebmlEl(id, payload) {
  const body = payload instanceof Uint8Array ? payload : concatBytes(payload);
  return concatBytes([idBytes(id), encodeEbmlSize(body.length), body]);
}

function ebmlUint(id, value) {
  return ebmlEl(id, uintBytes(value));
}

function ebmlStr(id, str) {
  return ebmlEl(id, encodeUtf8(str));
}

function ebmlFloat64(id, value) {
  return ebmlEl(id, float64Bytes(value));
}

function buildSimpleBlock(trackNumber, relativeTimeMs, isKeyFrame, frameData) {
  const rel = Math.max(-32768, Math.min(32767, Math.round(relativeTimeMs)));
  const header = new Uint8Array(4);
  header[0] = 0x80 | (trackNumber & 0x7f);
  header[1] = (rel >> 8) & 0xff;
  header[2] = rel & 0xff;
  header[3] = isKeyFrame ? 0x80 : 0x00;
  return ebmlEl(0xa3, [header, frameData]);
}

/**
 * Muxes raw WebCodecs encoded VP8/VP9 video chunks into a complete WebM Blob/Uint8Array.
 *
 * @param {object} opts
 * @param {number} opts.width
 * @param {number} opts.height
 * @param {number} opts.fps
 * @param {'V_VP9'|'V_VP8'} opts.codec
 * @param {number} opts.durationMs - Exact target duration written to Segment Info -> Duration.
 * @param {Array<{ data: Uint8Array, timestampUs: number, keyFrame: boolean }>} opts.chunks
 * @returns {Uint8Array}
 */
export function muxWebmVideo({
  width,
  height,
  fps = 30,
  codec = 'V_VP9',
  durationMs,
  chunks = [],
}) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new Error('Nenhum quadro codificado disponível para montar o vídeo WebM.');
  }

  const safeW = Math.max(2, Math.round(Number(width) || 2));
  const safeH = Math.max(2, Math.round(Number(height) || 2));
  const safeFps = Math.max(1, Number(fps) || 30);
  const safeDurMs = Math.max(1, Number(durationMs) || Math.round((chunks.length * 1000) / safeFps));
  const defaultDurationNs = Math.max(1, Math.round(1_000_000_000 / safeFps));
  const codecId = codec === 'V_VP8' ? 'V_VP8' : 'V_VP9';

  // EBML Header
  const ebmlHeader = ebmlEl(0x1a45dfa3, [
    ebmlUint(0x4286, 1),        // EBMLVersion
    ebmlUint(0x42f7, 1),        // EBMLReadVersion
    ebmlUint(0x42f2, 4),        // EBMLMaxIDLength
    ebmlUint(0x42f3, 8),        // EBMLMaxSizeLength
    ebmlStr(0x4282, 'webm'),    // DocType
    ebmlUint(0x4287, 4),        // DocTypeVersion
    ebmlUint(0x4285, 2),        // DocTypeReadVersion
  ]);

  // Segment Info (TimestampScale = 1,000,000 ns => 1 ms per tick)
  const infoEl = ebmlEl(0x1549a966, [
    ebmlUint(0x2ad7b1, 1_000_000),   // TimestampScale (1 ms)
    ebmlFloat64(0x4489, safeDurMs),  // Duration (exact ms!)
    ebmlStr(0x4d80, 'IllustraStudio'),
    ebmlStr(0x5741, 'IllustraStudio'),
  ]);

  // Tracks (single video track, TrackNumber = 1)
  const videoEl = ebmlEl(0xe0, [
    ebmlUint(0xb0, safeW), // PixelWidth
    ebmlUint(0xba, safeH), // PixelHeight
  ]);

  const trackEntry = ebmlEl(0xae, [
    ebmlUint(0xd7, 1),                 // TrackNumber
    ebmlUint(0x73c5, 1),               // TrackUID
    ebmlUint(0x9c, 0),                 // FlagLacing = false
    ebmlUint(0x83, 1),                 // TrackType = video
    ebmlStr(0x86, codecId),            // CodecID
    ebmlUint(0x23e383, defaultDurationNs), // DefaultDuration
    videoEl,
  ]);

  const tracksEl = ebmlEl(0x1654ae6b, [trackEntry]);

  // Group chunks into Clusters (new Cluster on keyframes or when relative timestamp exceeds 30s)
  const clusters = [];
  const cuePoints = [];
  let currentClusterTs = 0;
  let currentBlocks = [];
  let currentHasKeyFrame = false;
  let clusterOffset = infoEl.length + tracksEl.length;
  let prevTsMs = 0;

  const flushCluster = () => {
    if (currentBlocks.length === 0) return;
    const clusterEl = ebmlEl(0x1f43b675, [
      ebmlUint(0xe7, currentClusterTs), // Cluster Timestamp
      ...currentBlocks,
    ]);
    if (currentHasKeyFrame) {
      cuePoints.push({
        timeMs: currentClusterTs,
        position: clusterOffset,
      });
    }
    clusters.push(clusterEl);
    clusterOffset += clusterEl.length;
    currentBlocks = [];
    currentHasKeyFrame = false;
  };

  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i];
    const data = ch.data instanceof Uint8Array ? ch.data : new Uint8Array(ch.data);
    if (data.length === 0) continue;

    const rawMs = Math.round((Number(ch.timestampUs) || 0) / 1000);
    const tsMs = i === 0 ? Math.max(0, rawMs) : Math.max(prevTsMs, rawMs);
    prevTsMs = tsMs;
    const isKey = i === 0 ? true : Boolean(ch.keyFrame);

    const needsNewCluster =
      currentBlocks.length > 0 &&
      (isKey || tsMs - currentClusterTs >= 30_000);

    if (needsNewCluster) {
      flushCluster();
    }
    if (currentBlocks.length === 0) {
      currentClusterTs = tsMs;
    }

    const relMs = tsMs - currentClusterTs;
    currentBlocks.push(buildSimpleBlock(1, relMs, isKey, data));
    if (isKey) currentHasKeyFrame = true;
  }
  flushCluster();

  // Build Cues element for instant scrubbing
  const cueEls = cuePoints.map((cp) =>
    ebmlEl(0xbb, [
      ebmlUint(0xb3, cp.timeMs), // CueTime
      ebmlEl(0xb7, [
        ebmlUint(0xf7, 1),           // CueTrack
        ebmlUint(0xf1, cp.position), // CueClusterPosition (relative to Segment payload)
      ]),
    ])
  );
  const cuesEl = cueEls.length > 0 ? ebmlEl(0x1c53bb6b, cueEls) : new Uint8Array(0);

  const segmentPayload = concatBytes([infoEl, tracksEl, ...clusters, cuesEl]);
  const segmentEl = ebmlEl(0x18538067, segmentPayload);

  return concatBytes([ebmlHeader, segmentEl]);
}

function readEbmlVint(bytes, offset, keepMarker = false) {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  if (first === 0) return null;
  let mask = 0x80;
  let length = 1;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length++;
  }
  if (length > 8 || offset + length > bytes.length) return null;

  let value = keepMarker ? first : (first & (mask - 1));
  let allOnes = !keepMarker && value === mask - 1;
  for (let i = 1; i < length; i++) {
    const b = bytes[offset + i];
    value = value * 256 + b;
    if (b !== 0xff) allOnes = false;
  }
  return { value, length, unknown: allOnes };
}

/**
 * Safely patches an existing Info -> Duration float (4 or 8 bytes) in-place inside a WebM buffer.
 * Used as a lightweight metadata fix for MediaRecorder fallback WebM outputs.
 * Never shifts offsets, so Cues/Clusters remain 100% intact.
 */
export function patchWebmDurationInPlace(inputBytes, durationMs) {
  const bytes = inputBytes instanceof Uint8Array
    ? new Uint8Array(inputBytes)
    : new Uint8Array(inputBytes || 0);
  if (bytes.length < 16) return bytes;

  const safeDur = Math.max(1, Number(durationMs) || 0);
  const scanLimit = Math.min(bytes.length, 4096);

  // Locate Segment (0x18538067), then Info (0x1549A966), then Duration (0x4489)
  let pos = 0;
  while (pos < scanLimit) {
    const id = readEbmlVint(bytes, pos, true);
    if (!id) break;
    const size = readEbmlVint(bytes, pos + id.length, false);
    if (!size) break;
    const dataStart = pos + id.length + size.length;
    if (id.value === 0x18538067) {
      const segEnd = size.unknown ? Math.min(bytes.length, dataStart + 4096) : Math.min(bytes.length, dataStart + size.value);
      let sPos = dataStart;
      while (sPos < segEnd) {
        const sid = readEbmlVint(bytes, sPos, true);
        if (!sid) break;
        const sSize = readEbmlVint(bytes, sPos + sid.length, false);
        if (!sSize) break;
        const sStart = sPos + sid.length + sSize.length;
        if (sid.value === 0x1549a966) {
          const infoEnd = sSize.unknown ? Math.min(bytes.length, sStart + 1024) : Math.min(bytes.length, sStart + sSize.value);
          let iPos = sStart;
          let tsScale = 1_000_000;
          let durOffset = -1;
          let durLen = 0;
          while (iPos < infoEnd) {
            const iid = readEbmlVint(bytes, iPos, true);
            if (!iid) break;
            const iSize = readEbmlVint(bytes, iPos + iid.length, false);
            if (!iSize) break;
            const iStart = iPos + iid.length + iSize.length;
            if (iid.value === 0x2ad7b1 && iSize.value >= 1 && iSize.value <= 8) {
              let val = 0;
              for (let k = 0; k < iSize.value; k++) val = val * 256 + bytes[iStart + k];
              if (val > 0) tsScale = val;
            } else if (iid.value === 0x4489 && (iSize.value === 4 || iSize.value === 8)) {
              durOffset = iStart;
              durLen = iSize.value;
            }
            if (iSize.unknown) break;
            iPos = iStart + iSize.value;
          }
          if (durOffset >= 0 && durOffset + durLen <= bytes.length) {
            const scaled = safeDur * (1_000_000 / tsScale);
            const dv = new DataView(bytes.buffer, bytes.byteOffset + durOffset, durLen);
            if (durLen === 8) dv.setFloat64(0, scaled, false);
            else dv.setFloat32(0, scaled, false);
          }
          return bytes;
        }
        if (sSize.unknown) break;
        sPos = sStart + sSize.value;
      }
      return bytes;
    }
    if (size.unknown) break;
    pos = dataStart + size.value;
  }
  return bytes;
}
