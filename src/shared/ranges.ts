// Bookkeeping for a streamed clip that is written straight to disk (DESIGN 9.2). Pieces carry their byte
// offset, arrive in any order and may overlap only by mistake: the file is complete when the ranges cover
// [0, size) exactly with the announced number of pieces. Only `seq -> [offset, length]` is kept in memory.
export type RangeFault =
  | 'bad_seq'
  | 'bad_offset'
  | 'duplicate'
  | 'piece_too_large'
  | 'empty_piece'
  | 'too_large'
  | 'overlap'
  | 'bad_end'
  | 'size_mismatch';

export type RangeResult = 'ok' | 'done' | RangeFault;

export const RANGE_MAX_PIECES = 100_000;
export const RANGE_MAX_PIECE_BYTES = 262_144;

export interface RangeTrackerParams {
  maxBytes: number;
  maxPieceBytes?: number;
  maxPieces?: number;
}

export class RangeTracker {
  readonly maxBytes: number;
  readonly maxPieceBytes: number;
  readonly maxPieces: number;
  private readonly bySeq = new Map<number, [number, number]>();
  /** Sorted, non-overlapping [start, end) ranges. */
  private ranges: [number, number][] = [];
  private bytes = 0;
  private endPieces = -1;
  private endSize = -1;

  constructor(p: RangeTrackerParams) {
    if (!Number.isFinite(p.maxBytes) || p.maxBytes < 1) throw new RangeError('maxBytes must be positive');
    this.maxBytes = p.maxBytes;
    this.maxPieceBytes = p.maxPieceBytes ?? RANGE_MAX_PIECE_BYTES;
    this.maxPieces = p.maxPieces ?? RANGE_MAX_PIECES;
  }

  get received(): number {
    return this.bytes;
  }
  get count(): number {
    return this.bySeq.size;
  }
  get ended(): boolean {
    return this.endPieces >= 0;
  }
  get size(): number {
    return this.endSize;
  }
  get isComplete(): boolean {
    return this.endPieces >= 0 && this.bySeq.size === this.endPieces;
  }

  /** Index of the first range that ends after `pos`. */
  private lowerBound(pos: number): number {
    let lo = 0;
    let hi = this.ranges.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.ranges[mid]![1] <= pos) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  add(seq: number, offset: number, length: number): RangeResult {
    if (!Number.isInteger(seq) || seq < 0 || seq >= this.maxPieces) return 'bad_seq';
    if (this.endPieces >= 0 && seq >= this.endPieces) return 'bad_seq';
    if (!Number.isSafeInteger(offset) || offset < 0) return 'bad_offset';
    if (this.bySeq.has(seq)) return 'duplicate';
    if (!Number.isInteger(length) || length <= 0) return 'empty_piece';
    if (length > this.maxPieceBytes) return 'piece_too_large';
    const end = offset + length;
    if (end > this.maxBytes) return 'too_large';
    if (this.endSize >= 0 && end > this.endSize) return 'size_mismatch';
    const i = this.lowerBound(offset);
    if (i < this.ranges.length && this.ranges[i]![0] < end) return 'overlap';
    this.ranges.splice(i, 0, [offset, end]);
    this.bySeq.set(seq, [offset, length]);
    this.bytes += length;
    return this.check();
  }

  /** The sender's end marker: `pieces` pieces totalling `size` bytes. */
  end(pieces: number, size: number): RangeResult {
    if (this.endPieces >= 0) return 'bad_end';
    if (!Number.isInteger(pieces) || pieces < 1 || pieces > this.maxPieces) return 'bad_end';
    if (!Number.isInteger(size) || size < 1 || size < pieces) return 'bad_end';
    if (size > this.maxBytes) return 'too_large';
    for (const seq of this.bySeq.keys()) if (seq >= pieces) return 'bad_end';
    if (this.bytes > size) return 'size_mismatch';
    const last = this.ranges[this.ranges.length - 1];
    if (last && last[1] > size) return 'size_mismatch';
    this.endPieces = pieces;
    this.endSize = size;
    return this.check();
  }

  private check(): RangeResult {
    if (!this.isComplete) return 'ok';
    // No overlaps and every range ends at or before `size`: equal byte totals mean there is no gap.
    return this.bytes === this.endSize ? 'done' : 'size_mismatch';
  }
}
