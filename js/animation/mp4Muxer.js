/**
 * Pure-JavaScript ISO BMFF / MP4 muxer for WebCodecs H.264 (AVC1) VideoEncoder output.
 * Zero external dependencies — 100% compatible with browsers, Vite builds, and offline Android WebView.
 *
 * Key integrity guarantees:
 * - Never misclassifies 256–511 byte AVCC frames (0x00 0x00 0x01 XX) as Annex-B start codes.
 * - Full B-frame / reorder safety: automatically emits `ctts` (v0 shifted positive) + `edts/elst`
 *   when encoder output arrives out of presentation order (PTS != DTS).
 * - Multi-chunk GOP interleaving (`stsc` + `stco`/`co64`) for smooth hardware decoding on Android/iOS.
 * - Matches exact `colr` (nclx) color space metadata from WebCodecs decoderConfig.
 * - FastStart layout (`moov` placed before `mdat`) for instant playback, scrubbing, and sharing.
 */

const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function encodeAscii(str) {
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

function u8(val) {
  return new Uint8Array([val & 0xff]);
}

function u16(val) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, val >>> 0, false);
  return b;
}

function u32(val) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, val >>> 0, false);
  return b;
}

function i16(val) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setInt16(0, val | 0, false);
  return b;
}

function u64(val) {
  const n = Math.max(0, Math.floor(Number(val) || 0));
  const hi = Math.floor(n / 0x100000000);
  const lo = n >>> 0;
  return concatBytes([u32(hi), u32(lo)]);
}

function fixed16_16(val) {
  return u32(Math.round(val * 65536));
}

function box(type, ...payloads) {
  const body = payloads.length === 1 && payloads[0] instanceof Uint8Array
    ? payloads[0]
    : concatBytes(payloads);
  const totalSize = 8 + body.length;
  return concatBytes([u32(totalSize), encodeAscii(type), body]);
}

function fullBox(type, version, flags, ...payloads) {
  const vf = new Uint8Array([
    version & 0xff,
    (flags >>> 16) & 0xff,
    (flags >>> 8) & 0xff,
    flags & 0xff,
  ]);
  return box(type, vf, ...payloads);
}

function readBeUint(bytes, offset, byteCount) {
  let val = 0;
  for (let i = 0; i < byteCount; i++) {
    val = val * 256 + bytes[offset + i];
  }
  return val;
}

/**
 * Strictly checks whether `bytes` is a complete, well-formed length-prefixed AVCC sample.
 * Prevents false Annex-B detection on 256–511 byte AVCC frames whose 4-byte length prefix
 * begins with `00 00 01 XX`.
 */
export function isValidAvccSample(bytes, lengthSize = 4) {
  if (!bytes || bytes.length <= lengthSize) return false;
  const safeLenSize = Math.max(1, Math.min(4, lengthSize | 0));
  let pos = 0;
  let naluCount = 0;
  while (pos < bytes.length) {
    if (pos + safeLenSize > bytes.length) return false;
    const nalLen = readBeUint(bytes, pos, safeLenSize);
    if (nalLen <= 0 || pos + safeLenSize + nalLen > bytes.length) return false;
    const header = bytes[pos + safeLenSize];
    // Forbidden zero bit (MSB of H.264 NAL header) must be 0
    if ((header & 0x80) !== 0) return false;
    pos += safeLenSize + nalLen;
    naluCount++;
  }
  return pos === bytes.length && naluCount > 0;
}

/**
 * Detects whether a byte buffer starts with an Annex-B start code (00 00 01 or 00 00 00 01).
 * For muxing decisions, prefer checking `isValidAvccSample()` first so valid 256–511 byte
 * AVCC samples are never misclassified as Annex-B.
 */
export function isAnnexB(bytes) {
  if (!bytes || bytes.length < 4) return false;
  return (
    (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1) ||
    (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0 && bytes[3] === 1)
  );
}

/**
 * Splits an Annex-B H.264 byte stream (0x000001 / 0x00000001 start codes) into raw NAL units.
 */
export function splitAnnexBNalus(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data || 0);
  const nalus = [];
  const starts = [];
  let i = 0;
  while (i + 3 < bytes.length) {
    if (bytes[i] === 0 && bytes[i + 1] === 0) {
      if (bytes[i + 2] === 1) {
        starts.push({ scStart: i, dataStart: i + 3 });
        i += 3;
        continue;
      }
      if (i + 4 < bytes.length && bytes[i + 2] === 0 && bytes[i + 3] === 1) {
        starts.push({ scStart: i, dataStart: i + 4 });
        i += 4;
        continue;
      }
    }
    i++;
  }
  for (let s = 0; s < starts.length; s++) {
    const start = starts[s].dataStart;
    const end = s + 1 < starts.length ? starts[s + 1].scStart : bytes.length;
    if (end > start) {
      nalus.push(bytes.subarray(start, end));
    }
  }
  return nalus;
}

/**
 * Converts an Annex-B H.264 sample to 4-byte length-prefixed AVCC format,
 * extracting SPS/PPS NAL units if present.
 */
export function annexBToAvcc(data) {
  const nalus = splitAnnexBNalus(data);
  const sps = [];
  const pps = [];
  const sliceParts = [];

  for (let i = 0; i < nalus.length; i++) {
    const nalu = nalus[i];
    if (nalu.length === 0) continue;
    const nalType = nalu[0] & 0x1f;
    if (nalType === 7) {
      sps.push(nalu);
      continue;
    }
    if (nalType === 8) {
      pps.push(nalu);
      continue;
    }
    if (nalType === 9) {
      continue; // Omit AUD (Access Unit Delimiter) inside MP4 samples
    }
    sliceParts.push(u32(nalu.length));
    sliceParts.push(nalu);
  }

  return {
    data: sliceParts.length > 0 ? concatBytes(sliceParts) : new Uint8Array(0),
    sps,
    pps,
  };
}

/**
 * Builds an ISO/IEC 14496-15 AVCDecoderConfigurationRecord (`avcC` payload) from SPS & PPS arrays.
 */
export function buildAvcCFromSpsPps(spsList, ppsList) {
  if (!spsList?.length || !ppsList?.length) {
    throw new Error('SPS/PPS ausentes para configurar o vídeo MP4 (H.264).');
  }
  const primarySps = spsList[0];
  const profileIdc = primarySps.length > 1 ? primarySps[1] : 0x64;
  const profileCompat = primarySps.length > 2 ? primarySps[2] : 0x00;
  const levelIdc = primarySps.length > 3 ? primarySps[3] : 0x28;

  const parts = [
    u8(1),                  // configurationVersion
    u8(profileIdc),         // AVCProfileIndication
    u8(profileCompat),      // profile_compatibility
    u8(levelIdc),           // AVCLevelIndication
    u8(0xff),               // 6 bits reserved (1) + 2 bits lengthSizeMinusOne (3 => 4 bytes)
    u8(0xe0 | (spsList.length & 0x1f)),
  ];

  for (let i = 0; i < spsList.length; i++) {
    parts.push(u16(spsList[i].length));
    parts.push(spsList[i]);
  }
  parts.push(u8(ppsList.length & 0xff));
  for (let i = 0; i < ppsList.length; i++) {
    parts.push(u16(ppsList[i].length));
    parts.push(ppsList[i]);
  }
  return concatBytes(parts);
}

function normalizeDescriptionToBytes(desc) {
  if (!desc) return null;
  if (desc instanceof Uint8Array) return desc;
  if (desc instanceof ArrayBuffer) return new Uint8Array(desc);
  if (ArrayBuffer.isView(desc)) return new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength);
  return null;
}

function buildColrBox(colorSpace) {
  if (!colorSpace || typeof colorSpace !== 'object') return null;
  const primMap = {
    bt709: 1,
    bt470bg: 5,
    smpte170m: 6,
  };
  const xferMap = {
    bt709: 1,
    smpte170m: 6,
    linear: 8,
    'iec61966-2-1': 13,
  };
  const matMap = {
    rgb: 0,
    bt709: 1,
    bt470bg: 5,
    smpte170m: 6,
  };
  const p = primMap[colorSpace.primaries];
  const t = xferMap[colorSpace.transfer];
  const m = matMap[colorSpace.matrix];
  if (!p || !t || !m) return null;
  return box(
    'colr',
    encodeAscii('nclx'),
    u16(p),
    u16(t),
    u16(m),
    u8(colorSpace.fullRange ? 0x80 : 0x00)
  );
}

function buildSttsBox(sampleDurations) {
  const runs = [];
  for (let i = 0; i < sampleDurations.length; i++) {
    const dur = Math.max(1, sampleDurations[i]);
    const last = runs[runs.length - 1];
    if (last && last.delta === dur) last.count++;
    else runs.push({ count: 1, delta: dur });
  }
  const parts = [u32(runs.length)];
  for (let i = 0; i < runs.length; i++) {
    parts.push(u32(runs[i].count), u32(runs[i].delta));
  }
  return fullBox('stts', 0, 0, ...parts);
}

function buildCttsBox(cttsOffsets) {
  const runs = [];
  for (let i = 0; i < cttsOffsets.length; i++) {
    const off = Math.max(0, Math.round(cttsOffsets[i]));
    const last = runs[runs.length - 1];
    if (last && last.offset === off) last.count++;
    else runs.push({ count: 1, offset: off });
  }
  const parts = [u32(runs.length)];
  for (let i = 0; i < runs.length; i++) {
    parts.push(u32(runs[i].count), u32(runs[i].offset));
  }
  // Version 0 (unsigned positive offsets shifted by media_time in elst) is supported universally
  return fullBox('ctts', 0, 0, ...parts);
}

function buildStscBox(chunkSampleCounts) {
  const runs = [];
  for (let i = 0; i < chunkSampleCounts.length; i++) {
    const count = chunkSampleCounts[i];
    const last = runs[runs.length - 1];
    if (!last || last.samplesPerChunk !== count) {
      runs.push({ firstChunk: i + 1, samplesPerChunk: count });
    }
  }
  const parts = [u32(runs.length)];
  for (let i = 0; i < runs.length; i++) {
    parts.push(u32(runs[i].firstChunk), u32(runs[i].samplesPerChunk), u32(1));
  }
  return fullBox('stsc', 0, 0, ...parts);
}

function buildMoov({
  width,
  height,
  timescale,
  durationTicks,
  avcCBytes,
  colorSpace,
  sampleSizes,
  sampleDurations,
  cttsOffsets,
  mediaTimeShift,
  keyFrameSampleNumbers,
  chunkSampleCounts,
  chunkOffsets,
  useCo64,
}) {
  const sampleCount = sampleSizes.length;
  const identityMatrix = concatBytes([
    u32(0x00010000), u32(0), u32(0),
    u32(0), u32(0x00010000), u32(0),
    u32(0), u32(0), u32(0x40000000),
  ]);

  const mvhd = fullBox(
    'mvhd',
    0,
    0,
    u32(0),
    u32(0),
    u32(timescale),
    u32(durationTicks),
    fixed16_16(1.0),
    u16(0x0100),
    u16(0),
    u32(0), u32(0),
    identityMatrix,
    new Uint8Array(24),
    u32(2)
  );

  const tkhd = fullBox(
    'tkhd',
    0,
    3, // enabled | in_movie
    u32(0),
    u32(0),
    u32(1),
    u32(0),
    u32(durationTicks),
    u32(0), u32(0),
    i16(0),
    i16(0),
    u16(0),
    u16(0),
    identityMatrix,
    fixed16_16(width),
    fixed16_16(height)
  );

  // Emit edit list whenever B-frame composition shift > 0
  const edts = mediaTimeShift > 0
    ? box(
        'edts',
        fullBox(
          'elst',
          0,
          0,
          u32(1),
          u32(durationTicks),
          u32(mediaTimeShift),
          fixed16_16(1.0)
        )
      )
    : null;

  const mdhd = fullBox(
    'mdhd',
    0,
    0,
    u32(0),
    u32(0),
    u32(timescale),
    u32(durationTicks),
    u16(0x55c4), // 'und'
    u16(0)
  );

  const hdlr = fullBox(
    'hdlr',
    0,
    0,
    u32(0),
    encodeAscii('vide'),
    u32(0), u32(0), u32(0),
    encodeAscii('VideoHandler\0')
  );

  const vmhd = fullBox('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0));
  const dinf = box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1)));

  const compressorName = new Uint8Array(32);
  const avcC = box('avcC', avcCBytes);
  const colrBox = buildColrBox(colorSpace);
  const pasp = box('pasp', u32(1), u32(1));
  const avc1Parts = [
    new Uint8Array(6),
    u16(1),
    u16(0), u16(0),
    new Uint8Array(12),
    u16(width),
    u16(height),
    fixed16_16(72),
    fixed16_16(72),
    u32(0),
    u16(1),
    compressorName,
    u16(0x0018),
    i16(-1),
    avcC,
  ];
  if (colrBox) avc1Parts.push(colrBox);
  avc1Parts.push(pasp);
  const stsd = fullBox('stsd', 0, 0, u32(1), box('avc1', ...avc1Parts));

  const stts = buildSttsBox(sampleDurations);
  const ctts = cttsOffsets ? buildCttsBox(cttsOffsets) : null;

  const stssParts = [u32(keyFrameSampleNumbers.length)];
  for (let i = 0; i < keyFrameSampleNumbers.length; i++) {
    stssParts.push(u32(keyFrameSampleNumbers[i]));
  }
  const stss = fullBox('stss', 0, 0, ...stssParts);

  const stsc = buildStscBox(chunkSampleCounts);

  const stszParts = [u32(0), u32(sampleCount)];
  for (let i = 0; i < sampleCount; i++) {
    stszParts.push(u32(sampleSizes[i]));
  }
  const stsz = fullBox('stsz', 0, 0, ...stszParts);

  const offsetParts = [u32(chunkOffsets.length)];
  for (let i = 0; i < chunkOffsets.length; i++) {
    offsetParts.push(useCo64 ? u64(chunkOffsets[i]) : u32(chunkOffsets[i]));
  }
  const chunkOffsetBox = fullBox(useCo64 ? 'co64' : 'stco', 0, 0, ...offsetParts);

  const stblParts = [stsd, stts];
  if (ctts) stblParts.push(ctts);
  stblParts.push(stss, stsc, stsz, chunkOffsetBox);

  const stbl = box('stbl', ...stblParts);
  const minf = box('minf', vmhd, dinf, stbl);
  const mdia = box('mdia', mdhd, hdlr, minf);
  const trakParts = [tkhd];
  if (edts) trakParts.push(edts);
  trakParts.push(mdia);

  return box('moov', mvhd, box('trak', ...trakParts));
}

/**
 * Muxes raw WebCodecs encoded H.264 chunks into a spec-compliant fastStart MP4 (`Uint8Array`).
 *
 * @param {object} opts
 * @param {number} opts.width
 * @param {number} opts.height
 * @param {number} opts.fps
 * @param {number} opts.durationMs
 * @param {ArrayBuffer|Uint8Array|null} [opts.avcDescription] - WebCodecs `meta.decoderConfig.description`
 * @param {object|null} [opts.colorSpace] - WebCodecs `meta.decoderConfig.colorSpace`
 * @param {Array<{ data: Uint8Array, timestampUs: number, durationUs?: number, keyFrame: boolean }>} opts.chunks
 * @returns {Uint8Array}
 */
export function muxMp4Video({
  width,
  height,
  fps = 30,
  durationMs,
  avcDescription = null,
  colorSpace = null,
  chunks = [],
}) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new Error('Nenhum quadro codificado disponível para montar o vídeo MP4.');
  }

  const safeW = Math.max(2, Math.round(Number(width) || 2));
  const safeH = Math.max(2, Math.round(Number(height) || 2));
  const safeFps = Math.max(1, Number(fps) || 30);
  const timescale = 90000; // Standard MPEG video clock (divisible by 24, 25, 30, 50, 60)

  const normalizedDesc = normalizeDescriptionToBytes(avcDescription);
  const descLengthSize =
    normalizedDesc && normalizedDesc.length >= 5
      ? Math.max(1, Math.min(4, (normalizedDesc[4] & 0x03) + 1))
      : 4;

  const samplePayloads = [];
  const sampleSizes = [];
  const samplePtsUs = [];
  const sampleDeclaredDurUs = [];
  const keyFrameSampleNumbers = [];
  const collectedSps = [];
  const collectedPps = [];

  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i];
    const raw = ch.data instanceof Uint8Array ? ch.data : new Uint8Array(ch.data || 0);
    if (raw.length === 0) continue;

    let sampleData = raw;
    // CRITICAL: Check valid AVCC structure FIRST before testing for Annex-B start codes!
    // Otherwise 256–511 byte AVCC frames starting with `00 00 01 XX` get falsely stripped & corrupted.
    if (normalizedDesc) {
      if (!isValidAvccSample(raw, descLengthSize) && isAnnexB(raw)) {
        const converted = annexBToAvcc(raw);
        sampleData = converted.data;
        if (converted.sps.length > 0 && collectedSps.length === 0) collectedSps.push(...converted.sps);
        if (converted.pps.length > 0 && collectedPps.length === 0) collectedPps.push(...converted.pps);
      }
    } else if (!isValidAvccSample(raw, 4) && isAnnexB(raw)) {
      const converted = annexBToAvcc(raw);
      sampleData = converted.data;
      if (converted.sps.length > 0 && collectedSps.length === 0) collectedSps.push(...converted.sps);
      if (converted.pps.length > 0 && collectedPps.length === 0) collectedPps.push(...converted.pps);
    }

    if (sampleData.length === 0) continue;

    samplePayloads.push(sampleData);
    sampleSizes.push(sampleData.length);
    samplePtsUs.push(Math.max(0, Number(ch.timestampUs) || 0));
    sampleDeclaredDurUs.push(
      Number.isFinite(Number(ch.durationUs)) && Number(ch.durationUs) > 0
        ? Number(ch.durationUs)
        : 0
    );
    if (samplePayloads.length === 1 || ch.keyFrame) {
      keyFrameSampleNumbers.push(samplePayloads.length);
    }
  }

  const sampleCount = samplePayloads.length;
  if (sampleCount === 0) {
    throw new Error('Nenhum dado H.264 válido encontrado para o arquivo MP4.');
  }

  const avcCBytes = normalizedDesc || buildAvcCFromSpsPps(collectedSps, collectedPps);

  // Detect whether encoder emitted B-frames (out-of-order PTS vs decode order)
  let hasReorder = false;
  for (let i = 1; i < sampleCount; i++) {
    if (samplePtsUs[i] < samplePtsUs[i - 1]) {
      hasReorder = true;
      break;
    }
  }

  // Compute target total duration and exact per-sample decode durations (stts)
  const targetDurationMs = Math.max(
    1,
    Number(durationMs) || Math.round((sampleCount * 1000) / safeFps)
  );
  const totalTargetTicks = Math.max(sampleCount, Math.round((targetDurationMs / 1000) * timescale));
  const defaultFrameTicks = Math.max(1, Math.round(timescale / safeFps));

  const sampleDurations = [];
  const dtsTicks = [];
  let cttsOffsets = null;
  let mediaTimeShift = 0;

  if (hasReorder) {
    // Sort unique PTS to derive exact presentation frame deltas without corruption
    const sortedPts = [...samplePtsUs].sort((a, b) => a - b);
    let accum = 0;
    for (let i = 0; i < sampleCount; i++) {
      dtsTicks.push(accum);
      let deltaTicks;
      if (i < sampleCount - 1) {
        const dtUs = sortedPts[i + 1] - sortedPts[i];
        deltaTicks = dtUs > 0
          ? Math.max(1, Math.round((dtUs / 1_000_000) * timescale))
          : (sampleDeclaredDurUs[i] > 0
              ? Math.max(1, Math.round((sampleDeclaredDurUs[i] / 1_000_000) * timescale))
              : defaultFrameTicks);
      } else {
        const rem = totalTargetTicks - accum;
        deltaTicks = rem > 0 ? rem : defaultFrameTicks;
      }
      sampleDurations.push(deltaTicks);
      accum += deltaTicks;
    }

    const basePtsUs = sortedPts[0];
    const rawOffsets = [];
    let minOff = 0;
    for (let i = 0; i < sampleCount; i++) {
      const ptsTick = Math.round(((samplePtsUs[i] - basePtsUs) / 1_000_000) * timescale);
      const off = ptsTick - dtsTicks[i];
      rawOffsets.push(off);
      if (off < minOff) minOff = off;
    }
    mediaTimeShift = minOff < 0 ? -minOff : 0;
    cttsOffsets = rawOffsets.map((o) => o + mediaTimeShift);
  } else {
    let accum = 0;
    for (let i = 0; i < sampleCount; i++) {
      dtsTicks.push(accum);
      let deltaTicks;
      if (i < sampleCount - 1) {
        const dtUs = samplePtsUs[i + 1] - samplePtsUs[i];
        deltaTicks = dtUs > 0
          ? Math.max(1, Math.round((dtUs / 1_000_000) * timescale))
          : (sampleDeclaredDurUs[i] > 0
              ? Math.max(1, Math.round((sampleDeclaredDurUs[i] / 1_000_000) * timescale))
              : defaultFrameTicks);
      } else {
        const rem = totalTargetTicks - accum;
        deltaTicks = rem > 0 ? rem : defaultFrameTicks;
      }
      sampleDurations.push(deltaTicks);
      accum += deltaTicks;
    }
  }

  let totalEncodedTicks = 0;
  for (let i = 0; i < sampleDurations.length; i++) totalEncodedTicks += sampleDurations[i];
  const durationTicks = Math.max(totalTargetTicks, totalEncodedTicks);

  // Group samples into GOP chunks (one chunk per keyframe group) for optimal mobile/hardware decoding
  const keySet = new Set(keyFrameSampleNumbers);
  const chunkSampleCounts = [];
  const chunkRelOffsets = [];
  let relPos = 0;
  let curCount = 0;
  for (let i = 0; i < sampleCount; i++) {
    const sampleNum = i + 1;
    if (i > 0 && keySet.has(sampleNum) && curCount > 0) {
      chunkSampleCounts.push(curCount);
      curCount = 0;
    }
    if (curCount === 0) {
      chunkRelOffsets.push(relPos);
    }
    relPos += sampleSizes[i];
    curCount++;
  }
  if (curCount > 0) {
    chunkSampleCounts.push(curCount);
  }

  const ftyp = box(
    'ftyp',
    encodeAscii('isom'),
    u32(0x200),
    encodeAscii('isom'),
    encodeAscii('iso2'),
    encodeAscii('avc1'),
    encodeAscii('mp41')
  );

  const mdatPayload = concatBytes(samplePayloads);
  const mdatBox = box('mdat', mdatPayload);

  // FastStart: place `moov` BEFORE `mdat` and resolve exact chunk byte offsets
  const buildWithBase = (baseOffset, useCo64) =>
    buildMoov({
      width: safeW,
      height: safeH,
      timescale,
      durationTicks,
      avcCBytes,
      colorSpace,
      sampleSizes,
      sampleDurations,
      cttsOffsets,
      mediaTimeShift,
      keyFrameSampleNumbers,
      chunkSampleCounts,
      chunkOffsets: chunkRelOffsets.map((r) => baseOffset + r),
      useCo64,
    });

  const probeMoov = buildWithBase(0, false);
  let mdatDataOffset = ftyp.length + probeMoov.length + 8;
  let useCo64 = mdatDataOffset + mdatPayload.length > 0xffffffff;
  let finalMoov = buildWithBase(mdatDataOffset, useCo64);
  let verifiedOffset = ftyp.length + finalMoov.length + 8;
  if (verifiedOffset !== mdatDataOffset) {
    mdatDataOffset = verifiedOffset;
    useCo64 = mdatDataOffset + mdatPayload.length > 0xffffffff;
    finalMoov = buildWithBase(mdatDataOffset, useCo64);
  }

  return concatBytes([ftyp, finalMoov, mdatBox]);
}
