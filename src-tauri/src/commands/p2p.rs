//! LAN world announcement and WebRTC tunnel commands (manual offer/answer signaling).

use focusite_p2p::{LanWatcher, P2pHandshakeResult, P2pRole, P2pSessionInfo, P2pSessionRegistry, StunTurnConfig, TurnServerEntry};
use serde::{Deserialize, Serialize};
use std::sync::{LazyLock, Mutex};
use tauri::{AppHandle, Emitter};

static P2P_REGISTRY: LazyLock<P2pSessionRegistry> = LazyLock::new(P2pSessionRegistry::new);

/// The code for a failed connection step, naming the firewall advice that fits this OS. Windows keeps the
/// plain code; its messages (and the port range in them) are in the locale files, which a test keeps in step.
fn connect_code(plain: &'static str, linux: &'static str, macos: &'static str) -> &'static str {
    if cfg!(target_os = "macos") {
        macos
    } else if cfg!(target_os = "linux") {
        linux
    } else {
        plain
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct P2pSessionDto {
    pub session_id: String,
    pub role: String, // "host" or "client"
    pub alias: String,
    pub instance_id: Option<String>,
    pub local_port: u16,
    pub target_port: Option<u16>,
    pub status: String,
    pub latency_ms: u32,
    pub bytes_sent: u64,
    pub bytes_received: u64,
    pub created_at: i64,
}

impl From<P2pSessionInfo> for P2pSessionDto {
    fn from(info: P2pSessionInfo) -> Self {
        Self {
            session_id: info.session_id,
            role: match info.role {
                P2pRole::Host => "host".to_string(),
                P2pRole::Client => "client".to_string(),
            },
            alias: info.alias,
            instance_id: info.instance_id,
            local_port: info.local_port,
            target_port: info.target_port,
            status: info.status,
            latency_ms: info.latency_ms,
            bytes_sent: info.bytes_sent,
            bytes_received: info.bytes_received,
            created_at: info.created_at,
        }
    }
}

#[tauri::command]
pub async fn start_p2p_host(
    instance_id: String,
    host_port: u16,
    alias: String,
) -> Result<P2pSessionDto, String> {
    P2P_REGISTRY
        .start_host(instance_id, host_port, alias)
        .await
        .map(P2pSessionDto::from)
        .map_err(super::ctx("E_PEER_HOST_FAILED"))
}

#[tauri::command]
pub async fn stop_p2p_session(session_id: String) -> Result<(), String> {
    P2P_REGISTRY
        .stop_session(&session_id)
        .await
        .map_err(super::ctx("E_PEER_CLOSE_FAILED"))
}

#[tauri::command]
pub async fn list_p2p_sessions() -> Result<Vec<P2pSessionDto>, String> {
    let list = P2P_REGISTRY.list_sessions().await;
    Ok(list.into_iter().map(P2pSessionDto::from).collect())
}

#[tauri::command]
pub async fn p2p_verify_handshake(session_id: String) -> Result<P2pHandshakeResult, String> {
    P2P_REGISTRY
        .verify_handshake(&session_id)
        .await
        .map_err(super::ctx(connect_code("E_PEER_HANDSHAKE_FAILED", "E_PEER_HANDSHAKE_FIREWALL_LINUX", "E_PEER_HANDSHAKE_FIREWALL_MACOS")))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelCodeDto {
    pub session: P2pSessionDto,
    /// Offer code (host) or answer code (guest) to hand to the friend.
    pub code: String,
}

/// Public STUN servers, plus the TURN relays the Worker issued (if any) for peers that cannot connect directly.
fn ice_config(turn: Option<Vec<TurnServerEntry>>) -> StunTurnConfig {
    StunTurnConfig { turn_servers: turn.unwrap_or_default(), ..StunTurnConfig::default() }
}

#[tauri::command]
pub async fn p2p_create_offer(
    instance_id: Option<String>,
    game_port: u16,
    alias: String,
    turn: Option<Vec<TurnServerEntry>>,
) -> Result<TunnelCodeDto, String> {
    let (info, code) = P2P_REGISTRY
        .create_tunnel_offer(instance_id, game_port, alias, &ice_config(turn))
        .await
        .map_err(super::ctx("E_PEER_INVITE_FAILED"))?;
    Ok(TunnelCodeDto { session: info.into(), code })
}

#[tauri::command]
pub async fn p2p_apply_answer(session_id: String, answer_code: String) -> Result<P2pSessionDto, String> {
    P2P_REGISTRY
        .apply_tunnel_answer(&session_id, &answer_code)
        .await
        .map(P2pSessionDto::from)
        .map_err(super::ctx("E_PEER_ANSWER_FAILED"))
}

#[tauri::command]
pub async fn p2p_join_with_offer(
    offer_code: String,
    local_port: Option<u16>,
    turn: Option<Vec<TurnServerEntry>>,
) -> Result<TunnelCodeDto, String> {
    let (info, code) = P2P_REGISTRY
        .join_tunnel(&offer_code, local_port.unwrap_or(0), &ice_config(turn))
        .await
        .map_err(super::ctx(connect_code("E_PEER_JOIN_FAILED", "E_PEER_JOIN_FIREWALL_LINUX", "E_PEER_JOIN_FIREWALL_MACOS")))?;
    Ok(TunnelCodeDto { session: info.into(), code })
}

/// Sets the files the peer of this session may fetch. Each entry is sha1 hex -> local path; nothing else is served.
#[tauri::command]
pub async fn p2p_serve_file(session_id: String, files: std::collections::HashMap<String, String>) -> Result<(), String> {
    let whitelist = files.into_iter().map(|(sha1, path)| (sha1, path.into())).collect();
    P2P_REGISTRY
        .serve_files(&session_id, whitelist)
        .await
        .map_err(super::ctx("E_PEER_SHARE_FAILED"))
}

/// Downloads a file from the session's peer into `dest`, verified against `sha1` and `size`.
#[tauri::command]
pub async fn p2p_fetch_file(session_id: String, sha1: String, size: u64, dest: String) -> Result<(), String> {
    // The peer chose both values: a bad hash would end up in a file name, a huge size would fill the disk.
    if sha1.len() != 40 || !sha1.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("invalid file hash".into());
    }
    if size == 0 || size > super::share::MAX_CUSTOM_JAR_BYTES {
        return Err("the file is too large to receive".into());
    }
    P2P_REGISTRY
        .fetch_file(&session_id, &sha1, size, std::path::Path::new(&dest))
        .await
        .map_err(super::ctx("E_PEER_FETCH_FAILED"))
}

/// The running LAN world listener; at most one.
static LAN_WATCHER: Mutex<Option<LanWatcher>> = Mutex::new(None);

/// Starts reporting the local game's LAN world: emits `lan-world` with its port, or null when it closes.
#[tauri::command]
pub async fn lan_world_watch_start(app: AppHandle) -> Result<(), String> {
    if LAN_WATCHER.lock().map_err(|e| e.to_string())?.is_some() {
        return Ok(());
    }
    let (watcher, mut rx) = LanWatcher::start().map_err(super::ctx("E_LAN_LISTEN_FAILED"))?;
    *LAN_WATCHER.lock().map_err(|e| e.to_string())? = Some(watcher);
    tauri::async_runtime::spawn(async move {
        let _ = app.emit("lan-world", *rx.borrow());
        while rx.changed().await.is_ok() {
            let _ = app.emit("lan-world", *rx.borrow());
        }
    });
    Ok(())
}

#[tauri::command]
pub fn lan_world_watch_stop() {
    if let Ok(mut guard) = LAN_WATCHER.lock() {
        *guard = None;
    }
}

/// What the user should do about the firewall before a party: "linux" (allow the tunnel ports by hand) or "none".
/// Windows and macOS have no step of ours: the system shows its own prompt for a program without a rule.
#[tauri::command]
pub async fn p2p_firewall_advice() -> Result<&'static str, String> {
    Ok(if cfg!(target_os = "linux") { "linux" } else { "none" })
}

#[cfg(test)]
mod tests {
    /// The Linux advice in the locale files names the ports the tunnel binds; it must follow `UDP_PORT_RANGE`.
    #[test]
    fn firewall_advice_names_the_tunnel_port_range() {
        let (from, to) = focusite_p2p::UDP_PORT_RANGE;
        let (dash, colon) = (format!("{from}-{to}"), format!("{from}:{to}"));
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("src").join("i18n").join("locales");
        for file in ["zh-TW.ts", "en-US.ts"] {
            let text = std::fs::read_to_string(dir.join(file)).unwrap();
            // (key, the text also gives the ufw form)
            for (code, ufw) in [
                ("E_PEER_JOIN_FIREWALL_LINUX", true),
                ("E_PEER_HANDSHAKE_FIREWALL_LINUX", true),
                ("firewallLinuxBody", true),
            ] {
                let line = text.lines().find(|l| l.trim_start().starts_with(code)).unwrap_or_else(|| panic!("{file}: {code} missing"));
                assert!(line.contains(&dash), "{file}: {code} must name {dash}");
                assert!(!ufw || line.contains(&colon), "{file}: {code} must also name {colon} (ufw)");
            }
        }
    }

    #[test]
    fn connect_code_picks_the_code_for_this_os() {
        let code = super::connect_code("plain", "linux", "macos");
        assert_eq!(code, if cfg!(target_os = "macos") { "macos" } else if cfg!(target_os = "linux") { "linux" } else { "plain" });
    }
}
