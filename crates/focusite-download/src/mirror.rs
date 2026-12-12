//! Mirror fallback and dynamic URL rewriting for official Minecraft services.

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MirrorProvider {
    Official,
    Bmclapi,
}

pub struct MirrorManager;

impl MirrorManager {
    /// Rewrites an official Mojang URL to a selected mirror equivalent.
    pub fn rewrite_url(url: &str, mirror: MirrorProvider) -> String {
        match mirror {
            MirrorProvider::Official => url.to_string(),
            MirrorProvider::Bmclapi => {
                url.replace("https://launchermeta.mojang.com", "https://bmclapi2.bangbang93.com")
                    .replace("https://launcher.mojang.com", "https://bmclapi2.bangbang93.com")
                    .replace("https://piston-meta.mojang.com", "https://bmclapi2.bangbang93.com")
                    .replace("https://piston-data.mojang.com", "https://bmclapi2.bangbang93.com")
                    .replace("https://resources.download.minecraft.net", "https://bmclapi2.bangbang93.com/assets")
                    .replace("https://libraries.minecraft.net", "https://bmclapi2.bangbang93.com/maven")
                    // Loaders: BMCLAPI has Fabric meta and one Maven for Fabric, Forge and NeoForge (not Quilt).
                    .replace("https://meta.fabricmc.net", "https://bmclapi2.bangbang93.com/fabric-meta")
                    .replace("https://maven.fabricmc.net", "https://bmclapi2.bangbang93.com/maven")
                    .replace("https://maven.minecraftforge.net", "https://bmclapi2.bangbang93.com/maven")
                    .replace("https://maven.neoforged.net/releases", "https://bmclapi2.bangbang93.com/maven")
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_bmclapi_rewrite() {
        let original = "https://launchermeta.mojang.com/mc/game/version_manifest_v2.json";
        let rewritten = MirrorManager::rewrite_url(original, MirrorProvider::Bmclapi);
        assert_eq!(rewritten, "https://bmclapi2.bangbang93.com/mc/game/version_manifest_v2.json");

        let piston = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
        let piston_rewritten = MirrorManager::rewrite_url(piston, MirrorProvider::Bmclapi);
        assert_eq!(piston_rewritten, "https://bmclapi2.bangbang93.com/mc/game/version_manifest_v2.json");

        let asset = "https://resources.download.minecraft.net/ab/abcdef123";
        let asset_rewritten = MirrorManager::rewrite_url(asset, MirrorProvider::Bmclapi);
        assert_eq!(asset_rewritten, "https://bmclapi2.bangbang93.com/assets/ab/abcdef123");

        let lib = "https://libraries.minecraft.net/org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3.jar";
        let lib_rewritten = MirrorManager::rewrite_url(lib, MirrorProvider::Bmclapi);
        assert_eq!(lib_rewritten, "https://bmclapi2.bangbang93.com/maven/org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3.jar");
    }

    #[test]
    fn loaders_are_mirrored_except_quilt() {
        let r = |u: &str| MirrorManager::rewrite_url(u, MirrorProvider::Bmclapi);
        assert_eq!(
            r("https://meta.fabricmc.net/v2/versions/loader/1.21.4/0.16.9/profile/json"),
            "https://bmclapi2.bangbang93.com/fabric-meta/v2/versions/loader/1.21.4/0.16.9/profile/json"
        );
        assert_eq!(
            r("https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar"),
            "https://bmclapi2.bangbang93.com/maven/net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar"
        );
        assert_eq!(
            r("https://maven.minecraftforge.net/net/minecraftforge/forge/1.20.1-47.3.0/forge-1.20.1-47.3.0-installer.jar"),
            "https://bmclapi2.bangbang93.com/maven/net/minecraftforge/forge/1.20.1-47.3.0/forge-1.20.1-47.3.0-installer.jar"
        );
        assert_eq!(
            r("https://maven.neoforged.net/releases/net/neoforged/neoforge/21.4.0-beta/neoforge-21.4.0-beta-installer.jar"),
            "https://bmclapi2.bangbang93.com/maven/net/neoforged/neoforge/21.4.0-beta/neoforge-21.4.0-beta-installer.jar"
        );
        // BMCLAPI has no Quilt mirror (404), so Quilt stays official.
        let quilt = "https://meta.quiltmc.org/v3/versions/loader/1.21.4";
        assert_eq!(r(quilt), quilt);
    }
}
