//! Local skin management service communicating with Tauri backend.

import { transport } from "./transport";

export interface SkinItem {
  id: string;
  filename: string;
  name: string;
  path: string;
  bytes: number[];
  blobUrl?: string;
}

export const skinService = {
  /**
   * Lists all local skin files stored in %APPDATA%/focusite_launcher/skins/.
   */
  async listLocalSkins(): Promise<SkinItem[]> {
    try {
      const list = await transport.call<SkinItem[]>("skin_list_local");
      return list.map((item) => {
        const blob = new Blob([new Uint8Array(item.bytes)], {
          type: "image/png",
        });
        const blobUrl = URL.createObjectURL(blob);
        return {
          ...item,
          blobUrl,
        };
      });
    } catch (err) {
      console.error("skin_list_local failed:", err);
    }
    return [];
  },

  /**
   * Saves a new skin file to %APPDATA%/focusite_launcher/skins/.
   */
  async saveLocalSkin(name: string, file: File): Promise<SkinItem> {
    const arrayBuffer = await file.arrayBuffer();
    const bytes = Array.from(new Uint8Array(arrayBuffer));

    const item = await transport.call<SkinItem>("skin_save_local", {
      name,
      bytes,
    });
    const blob = new Blob([new Uint8Array(item.bytes)], {
      type: "image/png",
    });
    const blobUrl = URL.createObjectURL(blob);
    return {
      ...item,
      blobUrl,
    };
  },

  /**
   * Deletes a local skin file.
   */
  deleteLocalSkin: (filename: string) => transport.call<void>("skin_delete_local", { filename }),
};
