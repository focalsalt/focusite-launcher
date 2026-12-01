/** The generated terrain shape and how it is split between workers. Kept free of deepslate for the main bundle. */

/** Cell values of the generated mask. */
export const M = { AIR: 0, SOLID: 1, FLUID: 2 } as const;

export interface TerrainRegion {
  seed: string;
  /** World block position of grid cell (0, 0, 0). */
  origin: [number, number, number];
  /** Grid size in blocks: x, y, z. */
  size: [number, number, number];
}

export interface Slab {
  /** Grid z range covered (z1 exclusive). */
  z0: number;
  z1: number;
  /** Indexed (y * (z1 - z0) + z - z0) * W + x. */
  cells: Uint8Array;
}

/** The world's chunk rows (chunk z) overlapping the region. */
export const chunkRows = ({ origin, size }: TerrainRegion): number[] => {
  const first = origin[2] >> 4;
  const last = (origin[2] + size[2] - 1) >> 4;
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
};

/** Copies a slab into a whole-region mask indexed (y * D + z) * W + x. */
export const placeSlab = (mask: Uint8Array, [W, H, D]: [number, number, number], { z0, z1, cells }: Slab): void => {
  const layer = (z1 - z0) * W;
  for (let y = 0; y < H; y++) mask.set(cells.subarray(y * layer, (y + 1) * layer), (y * D + z0) * W);
};
