// Reassembly of a streamed clip (DESIGN 4.6). Pieces arrive over latent events in any order, and the end
// marker (piece count + total size) may arrive before the last pieces.
export type StreamError =
  | 'bad_seq'
  | 'duplicate'
  | 'piece_too_large'
  | 'empty_piece'
  | 'too_large'
  | 'bad_end'
  | 'size_mismatch';

export type StreamResult = 'ok' | 'done' | StreamError;

export const STREAM_MAX_PIECES = 100_000;
export const STREAM_MAX_PIECE_BYTES = 262_144;

export interface StreamAssemblerParams {
  maxBytes: number;
  maxPieceBytes?: number;
  maxPieces?: number;
}

export class StreamAssembler {
  readonly maxBytes: number;
  readonly maxPieceBytes: number;
  readonly maxPieces: number;
  private readonly parts = new Map<number, Uint8Array>();
  private bytes = 0;
  private endPieces = -1;
  private endSize = -1;

  constructor(p: StreamAssemblerParams) {
    if (!Number.isFinite(p.maxBytes) || p.maxBytes < 1) throw new RangeError('maxBytes must be positive');
    this.maxBytes = p.maxBytes;
    this.maxPieceBytes = p.maxPieceBytes ?? STREAM_MAX_PIECE_BYTES;
    this.maxPieces = p.maxPieces ?? STREAM_MAX_PIECES;
  }

  get received(): number {
    return this.bytes;
  }
  get count(): number {
    return this.parts.size;
  }
  get ended(): boolean {
    return this.endPieces >= 0;
  }
  get isComplete(): boolean {
    return this.endPieces >= 0 && this.parts.size === this.endPieces;
  }

  add(seq: number, data: Uint8Array): StreamResult {
    if (!Number.isInteger(seq) || seq < 0 || seq >= this.maxPieces) return 'bad_seq';
    if (this.endPieces >= 0 && seq >= this.endPieces) return 'bad_seq';
    if (this.parts.has(seq)) return 'duplicate';
    if (data.length === 0) return 'empty_piece';
    if (data.length > this.maxPieceBytes) return 'piece_too_large';
    if (this.bytes + data.length > this.maxBytes) return 'too_large';
    if (this.endSize >= 0 && this.bytes + data.length > this.endSize) return 'size_mismatch';
    this.parts.set(seq, data);
    this.bytes += data.length;
    return this.check();
  }

  /** The sender's end marker: `pieces` pieces (seq 0..pieces-1) totalling `size` bytes. */
  end(pieces: number, size: number): StreamResult {
    if (this.endPieces >= 0) return 'bad_end';
    if (!Number.isInteger(pieces) || pieces < 1 || pieces > this.maxPieces) return 'bad_end';
    if (!Number.isInteger(size) || size < 1 || size < pieces) return 'bad_end';
    if (size > this.maxBytes) return 'too_large';
    for (const seq of this.parts.keys()) if (seq >= pieces) return 'bad_end';
    if (this.bytes > size) return 'size_mismatch';
    this.endPieces = pieces;
    this.endSize = size;
    return this.check();
  }

  private check(): StreamResult {
    if (!this.isComplete) return 'ok';
    return this.bytes === this.endSize ? 'done' : 'size_mismatch';
  }

  /** Concatenation in seq order. Throws if not complete. */
  result(): Uint8Array {
    if (!this.isComplete) throw new Error('incomplete');
    const out = new Uint8Array(this.bytes);
    let off = 0;
    for (let i = 0; i < this.endPieces; i++) {
      const p = this.parts.get(i)!;
      out.set(p, off);
      off += p.length;
    }
    return out;
  }
}
