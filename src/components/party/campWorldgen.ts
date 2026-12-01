/**
 * Vanilla overworld noise stage (shape, caves, aquifers; no surface rules or features) through deepslate, which is
 * patched in patches/ to match the game block for block.
 */
import {
  ChunkPos,
  DensityFunction,
  FixedBiomeSource,
  Identifier,
  NoiseChunkGenerator,
  NoiseGeneratorSettings,
  NormalNoise,
  RandomState,
  WorldgenRegistries,
} from "deepslate";
import { M, type Slab, type TerrainRegion } from "./campMask.ts";

/** Shape of assets/party/data/worldgen.json (scripts/extract-worldgen.mjs). */
export interface WorldgenData {
  settings: object;
  densityFunctions: Record<string, unknown>;
  noises: Record<string, unknown>;
}

/** Returns a function generating one chunk row of the region. */
export const createRowGenerator = (data: WorldgenData, region: TerrainRegion): ((chunkZ: number) => Slab) => {
  for (const [id, json] of Object.entries(data.noises)) {
    WorldgenRegistries.NOISE.register(Identifier.parse(id), () => NormalNoise.fromJson(json));
  }
  for (const [id, json] of Object.entries(data.densityFunctions)) {
    WorldgenRegistries.DENSITY_FUNCTION.register(Identifier.parse(id), () => DensityFunction.fromJson(json));
  }
  const [ox, oy, oz] = region.origin;
  const [W, H, D] = region.size;
  // Only the visible height window is evaluated.
  const settings = { ...NoiseGeneratorSettings.fromJson(data.settings), noise: { minY: oy, height: H } };
  const generator = new NoiseChunkGenerator(new FixedBiomeSource(Identifier.create("plains")), settings);
  const state = new RandomState(settings, BigInt(region.seed));
  // The noise stage alone; the typings mark these private, and the public buildTerrain also runs surface rules.
  const stage = generator as unknown as {
    createNoiseChunk: (state: RandomState, chunk: object) => unknown;
    doFill: (chunk: object, noiseChunk: unknown) => void;
  };

  return (chunkZ) => {
    const z0 = Math.max(0, chunkZ * 16 - oz);
    const z1 = Math.min(D, chunkZ * 16 + 16 - oz);
    const cells = new Uint8Array(W * H * (z1 - z0));
    for (let chunkX = ox >> 4; chunkX <= (ox + W - 1) >> 4; chunkX++) {
      // doFill only needs these members of a Chunk; a real one requires a 16-aligned height window.
      const sink = {
        pos: ChunkPos.create(chunkX, chunkZ),
        getSectionIndex: (blockY: number) => blockY,
        getOrCreateSection: (blockY: number) => ({
          setBlockState: (lx: number, _ly: number, lz: number, block: { isFluid: () => boolean; getName: () => Identifier }) => {
            const x = chunkX * 16 + lx - ox;
            const z = chunkZ * 16 + lz - oz;
            if (x < 0 || x >= W || z < z0 || z >= z1) return;
            const value = block.isFluid() ? M.FLUID : block.getName().path === "air" ? M.AIR : M.SOLID;
            cells[((blockY - oy) * (z1 - z0) + z - z0) * W + x] = value;
          },
        }),
      };
      stage.doFill(sink, stage.createNoiseChunk(state, sink));
    }
    return { z0, z1, cells };
  };
};
