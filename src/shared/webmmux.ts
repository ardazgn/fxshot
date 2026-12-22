// 9.3 minimal WebM (Matroska) muxer for already encoded VP8/VP9 frames. Pure.
// Layout: EBML header, Segment (known size) { SeekHead, Info, Tracks, Cluster..., Cues }.

export interface MuxFrame {
  /** milliseconds, any origin: the first frame becomes 0 */
  ts: number;
  key: boolean;
  data: Uint8Array;
}

export interface MuxParams {
  codec: 'vp8' | 'vp9';
  width: number;
  height: number;
  frames: MuxFrame[];
  /** last frame duration for the Duration field (default: median-ish gap of the last frames, else 33 ms) */
  lastFrameMs?: number;
}

/** 'vp8' | 'vp09.00.10.08' | 'vp9' ... to our family name, null if neither. */
export function codecFamily(codec: string): 'vp8' | 'vp9' | null {
  const c = String(codec).toLowerCase();
  if (c === 'vp8') return 'vp8';
  if (c === 'vp9' || c.startsWith('vp09') || c.startsWith('vp9.')) return 'vp9';
  return null;
}

export const CLUSTER_MAX_MS = 5000;

const concat = (parts: Uint8Array[]): Uint8Array => {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

const idBytes = (id: number): Uint8Array => {
  const out: number[] = [];
  let v = id;
  while (v > 0) {
    out.unshift(v % 256);
    v = Math.floor(v / 256);
  }
  return new Uint8Array(out);
};

/** Smallest EBML size vint for `n`. */
function sizeBytes(n: number): Uint8Array {
  let len = 1;
  while (n > Math.pow(2, 7 * len) - 2) len++;
  const out = new Uint8Array(len);
  let v = n;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  out[0] = out[0]! | (0x80 >> (len - 1));
  return out;
}

const el = (id: number, ...children: Uint8Array[]): Uint8Array => {
  const body = concat(children);
  return concat([idBytes(id), sizeBytes(body.length), body]);
};

/** Unsigned integer element with the minimal (or fixed) byte count. */
function uintEl(id: number, value: number, fixedLen?: number): Uint8Array {
  let len = fixedLen ?? 1;
  while (value >= Math.pow(256, len)) len++;
  const b = new Uint8Array(len);
  let v = value;
  for (let i = len - 1; i >= 0; i--) {
    b[i] = v % 256;
    v = Math.floor(v / 256);
  }
  return el(id, b);
}

const strEl = (id: number, s: string): Uint8Array => el(id, new TextEncoder().encode(s));

function f64El(id: number, v: number): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v);
  return el(id, b);
}

// element ids
const EBML = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const SEEKHEAD = 0x114d9b74;
const SEEK = 0x4dbb;
const SEEK_ID = 0x53ab;
const SEEK_POS = 0x53ac;
const INFO = 0x1549a966;
const TIMECODE_SCALE = 0x2ad7b1;
const DURATION = 0x4489;
const MUXING_APP = 0x4d80;
const WRITING_APP = 0x5741;
const TRACKS = 0x1654ae6b;
const TRACK_ENTRY = 0xae;
const TRACK_NUMBER = 0xd7;
const TRACK_UID = 0x73c5;
const TRACK_TYPE = 0x83;
const FLAG_LACING = 0x9c;
const CODEC_ID = 0x86;
const VIDEO = 0xe0;
const PIXEL_WIDTH = 0xb0;
const PIXEL_HEIGHT = 0xba;
const CLUSTER = 0x1f43b675;
const TIMECODE = 0xe7;
const SIMPLE_BLOCK = 0xa3;
const CUES = 0x1c53bb6b;
const CUE_POINT = 0xbb;
const CUE_TIME = 0xb3;
const CUE_TRACK_POSITIONS = 0xb7;
const CUE_TRACK = 0xf7;
const CUE_CLUSTER_POSITION = 0xf1;

/**
 * Muxes `frames` (must start with a keyframe, timestamps non-decreasing) into a WebM file. Throws on invalid input.
 * Timestamps are rebased so the first frame is at 0; TimecodeScale is 1 ms. A new cluster starts at every
 * keyframe or when the current one would span more than CLUSTER_MAX_MS.
 */
export function muxWebm(p: MuxParams): Uint8Array {
  const { frames } = p;
  if (frames.length === 0) throw new Error('no frames');
  if (!frames[0]!.key) throw new Error('first frame must be a keyframe');
  if (!(p.width > 0) || !(p.height > 0)) throw new Error('bad size');
  const t0 = frames[0]!.ts;
  const rel = frames.map((f) => Math.max(0, Math.round(f.ts - t0)));

  // clusters
  interface Cl {
    start: number;
    blocks: Uint8Array[];
    key: boolean;
  }
  const clusters: Cl[] = [];
  let cur: Cl | null = null;
  frames.forEach((f, i) => {
    const t = rel[i]!;
    if (!cur || f.key || t - cur.start >= CLUSTER_MAX_MS) {
      cur = { start: t, blocks: [], key: f.key };
      clusters.push(cur);
    }
    const head = new Uint8Array(4);
    head[0] = 0x81; // track 1
    const dt = t - cur.start;
    head[1] = (dt >> 8) & 0xff;
    head[2] = dt & 0xff;
    head[3] = f.key ? 0x80 : 0x00;
    cur.blocks.push(el(SIMPLE_BLOCK, head, f.data));
  });
  const clusterBytes = clusters.map((c) => el(CLUSTER, uintEl(TIMECODE, c.start), ...c.blocks));

  let lastGap = p.lastFrameMs;
  if (lastGap === undefined) lastGap = frames.length > 1 ? Math.max(1, rel[rel.length - 1]! - rel[rel.length - 2]!) : 33;
  const durationMs = rel[rel.length - 1]! + lastGap;

  const info = el(INFO, uintEl(TIMECODE_SCALE, 1_000_000), strEl(MUXING_APP, 'fxshot'), strEl(WRITING_APP, 'fxshot'), f64El(DURATION, durationMs));
  const tracks = el(
    TRACKS,
    el(
      TRACK_ENTRY,
      uintEl(TRACK_NUMBER, 1),
      uintEl(TRACK_UID, 1),
      uintEl(TRACK_TYPE, 1),
      uintEl(FLAG_LACING, 0),
      strEl(CODEC_ID, p.codec === 'vp8' ? 'V_VP8' : 'V_VP9'),
      el(VIDEO, uintEl(PIXEL_WIDTH, p.width), uintEl(PIXEL_HEIGHT, p.height)),
    ),
  );

  // SeekHead with fixed 4-byte positions, so its own size is known before the positions are.
  const seekHead = (infoPos: number, tracksPos: number, cuesPos: number) =>
    el(
      SEEKHEAD,
      el(SEEK, el(SEEK_ID, idBytes(INFO)), uintEl(SEEK_POS, infoPos, 4)),
      el(SEEK, el(SEEK_ID, idBytes(TRACKS)), uintEl(SEEK_POS, tracksPos, 4)),
      el(SEEK, el(SEEK_ID, idBytes(CUES)), uintEl(SEEK_POS, cuesPos, 4)),
    );
  const shLen = seekHead(0, 0, 0).length;
  const infoPos = shLen;
  const tracksPos = infoPos + info.length;
  let pos = tracksPos + tracks.length;
  const clusterPos: number[] = [];
  for (const c of clusterBytes) {
    clusterPos.push(pos);
    pos += c.length;
  }
  const cuesPos = pos;
  // CueClusterPosition uses fixed 4 bytes, too
  const cues = el(
    CUES,
    ...clusters.map((c, i) =>
      el(CUE_POINT, uintEl(CUE_TIME, c.start), el(CUE_TRACK_POSITIONS, uintEl(CUE_TRACK, 1), uintEl(CUE_CLUSTER_POSITION, clusterPos[i]!, 4))),
    ),
  );

  const segmentBody = concat([seekHead(infoPos, tracksPos, cuesPos), info, tracks, ...clusterBytes, cues]);
  const ebml = el(
    EBML,
    uintEl(0x4286, 1), // EBMLVersion
    uintEl(0x42f7, 1), // EBMLReadVersion
    uintEl(0x42f2, 4), // EBMLMaxIDLength
    uintEl(0x42f3, 8), // EBMLMaxSizeLength
    strEl(0x4282, 'webm'),
    uintEl(0x4287, 4), // DocTypeVersion
    uintEl(0x4285, 2), // DocTypeReadVersion
  );
  // The Segment size always uses 8 bytes so it never depends on the body length.
  const segSize = new Uint8Array(8);
  let v = segmentBody.length;
  for (let i = 7; i >= 0; i--) {
    segSize[i] = v % 256;
    v = Math.floor(v / 256);
  }
  segSize[0] = 0x01;
  return concat([ebml, idBytes(SEGMENT), segSize, segmentBody]);
}
