// Minimal EBML patch that adds (or fixes) Segment/Info/Duration in a MediaRecorder WebM, which Chromium writes
// without a duration. Works on the first few KB of the file only; the caller re-attaches the untouched rest.
// SeekHead elements (stale after we grow Info) are replaced by an equally long Void element.

const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_SEEKHEAD = 0x114d9b74;
const ID_INFO = 0x1549a966;
const ID_CLUSTER = 0x1f43b675;
const ID_TIMECODE_SCALE = 0x2ad7b1;
const ID_DURATION = 0x4489;
const ID_VOID = 0xec;

interface Header {
  id: number;
  idLen: number;
  size: number | null; // null = unknown
  sizeLen: number;
}

function readHeader(b: Uint8Array, pos: number): Header | null {
  if (pos >= b.length) return null;
  const first = b[pos]!;
  let idLen = 1;
  while (idLen <= 4 && !(first & (0x80 >> (idLen - 1)))) idLen++;
  if (idLen > 4) return null;
  if (pos + idLen >= b.length) return null;
  let id = 0;
  for (let i = 0; i < idLen; i++) id = id * 256 + b[pos + i]!;
  const sp = pos + idLen;
  const s0 = b[sp]!;
  let sizeLen = 1;
  while (sizeLen <= 8 && !(s0 & (0x80 >> (sizeLen - 1)))) sizeLen++;
  if (sizeLen > 8 || sp + sizeLen > b.length) return null;
  let size = s0 & (0xff >> sizeLen);
  let allOnes = size === 0xff >> sizeLen;
  for (let i = 1; i < sizeLen; i++) {
    const v = b[sp + i]!;
    if (v !== 0xff) allOnes = false;
    size = size * 256 + v;
  }
  return { id, idLen, size: allOnes ? null : size, sizeLen };
}

/** Encodes `value` as an EBML size vint of exactly `len` bytes, or null if it does not fit. */
function encodeSize(value: number, len: number): Uint8Array | null {
  if (!Number.isSafeInteger(value) || value < 0) return null;
  if (value > Math.pow(2, 7 * len) - 2) return null;
  const out = new Uint8Array(len);
  let v = value;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  out[0] = out[0]! | (0x80 >> (len - 1));
  return out;
}

function readUint(b: Uint8Array, pos: number, len: number): number {
  let v = 0;
  for (let i = 0; i < len; i++) v = v * 256 + b[pos + i]!;
  return v;
}

function voidElement(len: number): Uint8Array | null {
  if (len < 2) return null;
  const out = new Uint8Array(len);
  out[0] = ID_VOID;
  if (len - 2 <= 126) {
    out[1] = 0x80 | (len - 2);
    return out;
  }
  if (len - 3 > 16382) return null;
  const n = len - 3;
  out[1] = 0x40 | (n >> 8);
  out[2] = n & 0xff;
  return out;
}

interface Edit {
  start: number;
  end: number;
  bytes: Uint8Array;
}

export interface WebmPatch {
  /** Replacement for the original bytes [0, replaced). */
  bytes: Uint8Array<ArrayBuffer>;
  replaced: number;
}

/**
 * @param head   the first N bytes of the WebM (must contain EBML header, Segment start and the whole Info element)
 * @param durationMs  duration to write
 * @returns null when the layout is not understood (caller keeps the original file)
 */
export function patchWebmDuration(head: Uint8Array, durationMs: number): WebmPatch | null {
  if (!(durationMs > 0) || !Number.isFinite(durationMs)) return null;
  const eb = readHeader(head, 0);
  if (!eb || eb.id !== ID_EBML || eb.size === null) return null;
  const segPos = eb.idLen + eb.sizeLen + eb.size;
  const seg = readHeader(head, segPos);
  if (!seg || seg.id !== ID_SEGMENT) return null;
  const segData = segPos + seg.idLen + seg.sizeLen;

  let info: { start: number; dataStart: number; end: number; hdr: Header } | null = null;
  const seeks: { start: number; end: number }[] = [];
  let pos = segData;
  let replaced = segData;
  while (pos < head.length) {
    const h = readHeader(head, pos);
    if (!h || h.id === ID_CLUSTER) break;
    if (h.size === null) return null;
    const dataStart = pos + h.idLen + h.sizeLen;
    const end = dataStart + h.size;
    if (end > head.length) break;
    if (h.id === ID_INFO && !info) info = { start: pos, dataStart, end, hdr: h };
    if (h.id === ID_SEEKHEAD) seeks.push({ start: pos, end });
    pos = end;
    replaced = end;
  }
  if (!info) return null;

  // Inside Info: TimecodeScale and Duration.
  let timecodeScale = 1_000_000;
  let dur: { dataStart: number; size: number } | null = null;
  let p = info.dataStart;
  while (p < info.end) {
    const h = readHeader(head, p);
    if (!h || h.size === null) return null;
    const ds = p + h.idLen + h.sizeLen;
    if (ds + h.size > info.end) return null;
    if (h.id === ID_TIMECODE_SCALE && h.size >= 1 && h.size <= 6) timecodeScale = readUint(head, ds, h.size) || timecodeScale;
    if (h.id === ID_DURATION) dur = { dataStart: ds, size: h.size };
    p = ds + h.size;
  }
  const value = (durationMs * 1_000_000) / timecodeScale;

  const edits: Edit[] = [];
  let added = 0;
  if (dur) {
    if (dur.size !== 4 && dur.size !== 8) return null;
    const bytes = new Uint8Array(dur.size);
    const dv = new DataView(bytes.buffer);
    if (dur.size === 8) dv.setFloat64(0, value);
    else dv.setFloat32(0, value);
    edits.push({ start: dur.dataStart, end: dur.dataStart + dur.size, bytes });
  } else {
    const bytes = new Uint8Array(11);
    bytes[0] = 0x44;
    bytes[1] = 0x89;
    bytes[2] = 0x88;
    new DataView(bytes.buffer).setFloat64(3, value);
    edits.push({ start: info.end, end: info.end, bytes });
    added = bytes.length;
    const newSize = encodeSize(info.hdr.size! + added, info.hdr.sizeLen);
    if (!newSize) return null;
    edits.push({ start: info.start + info.hdr.idLen, end: info.dataStart, bytes: newSize });
    if (seg.size !== null) {
      const ns = encodeSize(seg.size + added, seg.sizeLen);
      if (!ns) return null;
      edits.push({ start: segPos + seg.idLen, end: segData, bytes: ns });
    }
    for (const s of seeks) {
      const v = voidElement(s.end - s.start);
      if (!v) return null;
      edits.push({ start: s.start, end: s.end, bytes: v });
    }
  }

  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  const total = replaced + added;
  const out = new Uint8Array(new ArrayBuffer(total));
  let r = 0;
  let w = 0;
  for (const e of edits) {
    if (e.start < r || e.end > replaced) return null;
    out.set(head.subarray(r, e.start), w);
    w += e.start - r;
    out.set(e.bytes, w);
    w += e.bytes.length;
    r = e.end;
  }
  out.set(head.subarray(r, replaced), w);
  w += replaced - r;
  if (w !== total) return null;
  return { bytes: out, replaced };
}

/** Reads Segment/Info/Duration in milliseconds (test helper and sanity check). */
export function readWebmDurationMs(head: Uint8Array): number | null {
  const eb = readHeader(head, 0);
  if (!eb || eb.size === null) return null;
  const segPos = eb.idLen + eb.sizeLen + eb.size;
  const seg = readHeader(head, segPos);
  if (!seg || seg.id !== ID_SEGMENT) return null;
  let pos = segPos + seg.idLen + seg.sizeLen;
  while (pos < head.length) {
    const h = readHeader(head, pos);
    if (!h || h.id === ID_CLUSTER || h.size === null) return null;
    const ds = pos + h.idLen + h.sizeLen;
    if (h.id === ID_INFO) {
      let scale = 1_000_000;
      let p = ds;
      while (p < ds + h.size) {
        const c = readHeader(head, p);
        if (!c || c.size === null) return null;
        const cs = p + c.idLen + c.sizeLen;
        if (c.id === ID_TIMECODE_SCALE) scale = readUint(head, cs, c.size);
        if (c.id === ID_DURATION) {
          const dv = new DataView(head.buffer, head.byteOffset + cs, c.size);
          const v = c.size === 8 ? dv.getFloat64(0) : c.size === 4 ? dv.getFloat32(0) : NaN;
          return (v * scale) / 1_000_000;
        }
        p = cs + c.size;
      }
      return null;
    }
    pos = ds + h.size;
  }
  return null;
}
