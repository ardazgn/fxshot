export type ChunkError =
  | 'index_out_of_range'
  | 'duplicate'
  | 'chunk_too_large'
  | 'empty_chunk'
  | 'size_exceeded'
  | 'too_large'
  | 'size_mismatch';

export type ChunkResult = 'ok' | 'done' | ChunkError;

export interface ChunkAssemblerParams {
  total: number;
  /** Declared total size in bytes. */
  size: number;
  maxBytes: number;
  maxChunkBytes: number;
}

export class ChunkAssembler {
  readonly total: number;
  readonly size: number;
  readonly maxBytes: number;
  readonly maxChunkBytes: number;
  private readonly parts: (Uint8Array | undefined)[];
  private count = 0;
  private bytes = 0;

  constructor(p: ChunkAssemblerParams) {
    const err = ChunkAssembler.validate(p);
    if (err) throw new RangeError(err);
    this.total = p.total;
    this.size = p.size;
    this.maxBytes = p.maxBytes;
    this.maxChunkBytes = p.maxChunkBytes;
    this.parts = new Array(p.total);
  }

  /** Returns an error message for invalid parameters, otherwise null. */
  static validate(p: ChunkAssemblerParams): string | null {
    if (!Number.isInteger(p.total) || p.total < 1) return 'total must be a positive integer';
    if (!Number.isInteger(p.size) || p.size < 1) return 'size must be a positive integer';
    if (!Number.isFinite(p.maxBytes) || p.size > p.maxBytes) return 'size exceeds maxBytes';
    if (!Number.isFinite(p.maxChunkBytes) || p.maxChunkBytes < 1) return 'maxChunkBytes must be positive';
    if (p.total > p.size) return 'total exceeds size';
    return null;
  }

  get received(): number {
    return this.bytes;
  }

  get isComplete(): boolean {
    return this.count === this.total;
  }

  add(index: number, data: Uint8Array): ChunkResult {
    if (!Number.isInteger(index) || index < 0 || index >= this.total) return 'index_out_of_range';
    if (this.parts[index] !== undefined) return 'duplicate';
    if (data.length === 0) return 'empty_chunk';
    if (data.length > this.maxChunkBytes) return 'chunk_too_large';
    if (this.bytes + data.length > this.maxBytes) return 'too_large';
    if (this.bytes + data.length > this.size) return 'size_exceeded';
    this.parts[index] = data;
    this.count++;
    this.bytes += data.length;
    if (this.count === this.total) {
      if (this.bytes !== this.size) {
        // roll back is impossible to resume meaningfully; flag it
        return 'size_mismatch';
      }
      return 'done';
    }
    return 'ok';
  }

  /** Concatenation in index order. Throws if not complete. */
  result(): Uint8Array {
    if (!this.isComplete) throw new Error('incomplete');
    const out = new Uint8Array(this.bytes);
    let off = 0;
    for (const p of this.parts) {
      out.set(p!, off);
      off += p!.length;
    }
    return out;
  }
}
