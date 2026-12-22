// WebCodecs VideoEncoder wrapper shared by the replay buffer (9.3) and the live view (9.4). GLUE CODE: needs a
// real Chromium; the logic around it (ring, mux, reorder) is pure and tested in src/shared.
import { codecFamily } from '../shared/webmmux';

/** Tried in order: VP8 first (cheapest in software), then VP9 profile 0. H.264 is not available in CEF. */
export const ENCODER_CODECS = ['vp8', 'vp09.00.10.08'] as const;

export interface EncodedChunk {
  /** milliseconds (the VideoFrame timestamp / 1000) */
  ts: number;
  key: boolean;
  bytes: Uint8Array;
}

export interface EncoderHandle {
  /** full codec string, e.g. 'vp09.00.10.08' (what a VideoDecoder needs) */
  codec: string;
  family: 'vp8' | 'vp9';
  /** Encodes the canvas' current pixels. Returns false when the encoder is closed or failed. */
  encode(canvas: HTMLCanvasElement, tsMs: number, key: boolean): boolean;
  queueSize(): number;
  failed(): boolean;
  /**
   * Changes the bitrate of the running encoder (`configure()` on a configured encoder). The caller forces a
   * keyframe afterwards. Returns false when the encoder refused (it is then dead).
   */
  setBitrate(bps: number): boolean;
  close(): void;
}

export function webCodecsAvailable(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
}

/** Codec families (`vp8`, `vp9`) a realtime encoder accepts here. */
export async function supportedLiveCodecs(): Promise<string[]> {
  if (!webCodecsAvailable()) return [];
  const out: string[] = [];
  for (const codec of ENCODER_CODECS) {
    try {
      const r = await VideoEncoder.isConfigSupported({ codec, width: 640, height: 360, bitrate: 500_000, framerate: 15, latencyMode: 'realtime' });
      const fam = codecFamily(codec);
      if (r.supported && fam && !out.includes(fam)) out.push(fam);
    } catch {
      /* unsupported */
    }
  }
  return out;
}

export interface EncoderParams {
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  onChunk(c: EncodedChunk): void;
  onError?(e: unknown): void;
}

export async function createEncoder(p: EncoderParams): Promise<EncoderHandle | null> {
  if (!webCodecsAvailable()) return null;
  for (const codec of ENCODER_CODECS) {
    const config: VideoEncoderConfig = {
      codec,
      width: p.width,
      height: p.height,
      bitrate: p.bitrate,
      framerate: p.fps,
      latencyMode: 'realtime',
    };
    try {
      if (!(await VideoEncoder.isConfigSupported(config)).supported) continue;
      let dead = false;
      const enc = new VideoEncoder({
        output: (chunk) => {
          const bytes = new Uint8Array(chunk.byteLength);
          chunk.copyTo(bytes);
          p.onChunk({ ts: chunk.timestamp / 1000, key: chunk.type === 'key', bytes });
        },
        error: (e) => {
          dead = true;
          p.onError?.(e);
        },
      });
      enc.configure(config);
      const family = codecFamily(codec)!;
      return {
        codec,
        family,
        encode(canvas, tsMs, key) {
          if (dead || enc.state !== 'configured') return false;
          let frame: VideoFrame | null = null;
          try {
            frame = new VideoFrame(canvas, { timestamp: Math.round(tsMs * 1000) });
            enc.encode(frame, { keyFrame: key });
            return true;
          } catch (e) {
            dead = true;
            p.onError?.(e);
            return false;
          } finally {
            frame?.close();
          }
        },
        queueSize: () => enc.encodeQueueSize,
        failed: () => dead,
        setBitrate(bps) {
          if (dead || enc.state !== 'configured') return false;
          try {
            config.bitrate = Math.round(bps);
            enc.configure(config);
            return true;
          } catch (e) {
            dead = true;
            p.onError?.(e);
            return false;
          }
        },
        close() {
          dead = true;
          try {
            if (enc.state !== 'closed') enc.close();
          } catch {
            /* already closed */
          }
        },
      };
    } catch {
      /* try the next codec */
    }
  }
  return null;
}
