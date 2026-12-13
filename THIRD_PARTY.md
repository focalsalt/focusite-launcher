# Third-party material

The source code of Focusite Launcher is licensed under `MIT OR Apache-2.0` (see `LICENSE-MIT` and `LICENSE-APACHE`).
**That license does not cover the material listed below.** Each item stays under its owner's terms.

## Trailers Vision resource pack (CC-BY-4.0)

Block, campfire, particle, and celestial/weather textures used by the 3D camp scene are from **Trailers Vision** (Java Edition `26.3`), created by **DiamondIsntHere** and **Roxtro**, licensed under **CC-BY-4.0** (<https://creativecommons.org/licenses/by/4.0/>).
Source: <https://modrinth.com/resourcepack/trailers-vision>. Trailers Vision is not affiliated with Mojang AB.

| Path | What it is |
| --- | --- |
| `src/assets/party/block/` | All 127 block textures (`firefly_bush_firefly.png` renamed to `firefly_bush_emissive.png`) and `nether_portal.png.mcmeta`, `water_still.png.mcmeta` |
| `src/assets/party/campfire/` | All 3 campfire textures (`campfire_fire.png`, `campfire_log.png`, `campfire_log_lit.png`) and 2 `.mcmeta` files (`campfire_fire.png.mcmeta`, `campfire_log_lit.png.mcmeta`) |
| `src/assets/party/particle/` | All 61 particle textures (`firefly` and `generic_0..7` are generated procedurally in `campParticles.ts`) |
| `src/assets/party/environment/` | `sun.png`, `moon/*.png` (7 phases; new moon is generated procedurally in `campSky.ts`), `rain.png`, `snow.png`, `white_cushion.png` (from `entity/cushion/white_cushion.png`) |

## Minecraft game assets (not covered by MIT / Apache-2.0)

Minecraft is a trademark of Mojang AB / Microsoft; these files are not ours to license.

| Path | What it is |
| --- | --- |
| `src/assets/party/fonts/mojangles.ttf` | The Minecraft interface font |
| `src/assets/party/fonts/ascii_sga.ttf`, `illageralt.ttf` | Minecraft's Standard Galactic and Illager fonts |
| `src/assets/party/data/*.json` | Block model data in Minecraft's format |
| `src/assets/party/data/worldgen.json` | World generation data produced from a Minecraft client by `scripts/extract-worldgen.mjs` |

These were identified from their file names, formats and the scripts that read them. The exact origin of each file is not recorded in this repository.

## Fonts

| Path | License |
| --- | --- |
| `src/assets/party/fonts/unifont_t.otf`, `unifont_jp.otf` | GNU Unifont. Dual-licensed under SIL OFL 1.1 and GPL-2.0-or-later with the font embedding exception for releases since 13.0.04. The version bundled here has not been checked. See <https://unifoundry.com/unifont/> |

## Code dependencies

Their licenses are their own and are all permissive or file-level copyleft. Checked on 2026-12-11 with `cargo metadata` and `pnpm licenses list --prod`:

- Rust crates: MIT, Apache-2.0, BSD, ISC, Zlib, Unicode-3.0 and similar. Five crates are MPL-2.0 (`cssparser`, `cssparser-macros`, `dtoa-short`, `option-ext`, `selectors`), used unmodified.
- npm packages: MIT, ISC, BSD, Apache-2.0, 0BSD. No GPL-only package.
- `deepslate` 0.27.3 is patched in `patches/deepslate@0.27.3.patch`.
