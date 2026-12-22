// Live tab layout choice (DESIGN 9.10.5). Pure: tile count -> grid shape.

export const MAX_TILES = 9;

export interface GridDims {
  cols: number;
  rows: number;
}

/** 1 = full, 2 = side by side, 3-4 = 2x2, more = 3x3. */
export function gridDims(count: number): GridDims {
  const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (n <= 1) return { cols: 1, rows: 1 };
  if (n === 2) return { cols: 2, rows: 1 };
  if (n <= 4) return { cols: 2, rows: 2 };
  return { cols: 3, rows: 3 };
}

export type LiveLayout = { kind: 'grid'; cols: number; rows: number } | { kind: 'focus'; strip: number };

/** `focused`: a tile is shown big and the others form a strip (only meaningful with 2+ tiles). */
export function chooseLayout(count: number, focused: boolean): LiveLayout {
  const n = Math.max(0, Math.floor(count));
  if (focused && n >= 2) return { kind: 'focus', strip: n - 1 };
  return { kind: 'grid', ...gridDims(n) };
}
