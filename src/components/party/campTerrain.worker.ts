import { buildTerrain, Voxels, type TerrainOptions, type VoxelData } from "./campTerrain";

export interface TerrainRequest {
  size: [number, number, number];
  /** Block ids already placed (the island). */
  ids: Uint8Array;
  options: TerrainOptions;
}

self.onmessage = ({ data }: MessageEvent<TerrainRequest>) => {
  const [W, H, D] = data.size;
  const v = new Voxels(W, H, D);
  v.ids.set(data.ids);
  buildTerrain(v, data.options);
  const result: VoxelData = { ids: v.ids, blockLight: v.blockLight, skyLight: v.skyLight };
  self.postMessage(result, { transfer: [v.ids.buffer, v.blockLight.buffer, v.skyLight.buffer] });
};
