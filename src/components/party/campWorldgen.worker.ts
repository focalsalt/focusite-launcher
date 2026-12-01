import data from "@/assets/party/data/worldgen.json";
import type { Slab, TerrainRegion } from "./campMask";
import { createRowGenerator } from "./campWorldgen";

/** The first message sets the region; each following one asks for a chunk row. */
export type WorldgenRequest = { region: TerrainRegion } | { chunkZ: number };

let generate: ((chunkZ: number) => Slab) | undefined;

self.onmessage = ({ data: request }: MessageEvent<WorldgenRequest>) => {
  if ("region" in request) {
    generate = createRowGenerator(data, request.region);
    return;
  }
  const slab = generate!(request.chunkZ);
  self.postMessage(slab, { transfer: [slab.cells.buffer] });
};
