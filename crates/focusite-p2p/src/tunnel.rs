//! Real WebRTC tunnel: one DataChannel carries many Minecraft TCP connections.
//!
//! Signaling is manual (copy/paste of offer and answer codes), so no server is needed.
//! Host side: DataChannel <-> `127.0.0.1:<game port>`. Guest side: `127.0.0.1:<local port>` <-> DataChannel.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use bytes::BytesMut;
use sha1::{Digest, Sha1};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, Notify};
use webrtc::data_channel::{DataChannel, DataChannelEvent};
use webrtc::peer_connection::{
    PeerConnection, PeerConnectionBuilder, PeerConnectionEventHandler, RTCConfigurationBuilder,
    RTCIceGatheringState, RTCIceServer, RTCPeerConnectionState, RTCSessionDescription,
};
use webrtc::runtime::default_runtime;

use crate::webrtc::{
    decode_offline_signal, encode_offline_signal, DataChannelFrame, FrameType, SignalEnvelope,
    StunTurnConfig,
};
use crate::P2pError;

/// Payload size per DataChannel message; well below the SCTP message limit.
const CHUNK: usize = 16 * 1024;
const PING_INTERVAL: Duration = Duration::from_secs(2);
/// UDP ports the tunnel binds. Fixed so one firewall rule (or router rule) covers every session.
pub const UDP_PORT_RANGE: (u16, u16) = (47400, 47499);
const SETUP_TIMEOUT: Duration = Duration::from_secs(15);
/// Most simultaneous TCP connections one tunnel carries; a peer cannot open more.
const MAX_CONNS: usize = 32;
/// Reading from a local socket pauses while this many bytes wait in the DataChannel send buffer.
const SEND_HIGH_WATER: usize = 1024 * 1024;

fn rtc_err(context: &str, e: impl std::fmt::Display) -> P2pError {
    P2pError::WebRtcError(format!("{context}: {e}"))
}

/// Longest wait for the next piece of a file transfer before it is given up.
const FILE_STALL_TIMEOUT: Duration = Duration::from_secs(30);

/// What a registered connection hands back: its queue sender, queue receiver and cancel signal.
type ConnParts = (mpsc::Sender<Vec<u8>>, mpsc::Receiver<Vec<u8>>, Arc<Notify>);

struct Conn {
    tx: mpsc::Sender<Vec<u8>>,
    /// Wakes the TCP reader when the peer closed this connection.
    cancel: Arc<Notify>,
}

struct Shared {
    dc: Mutex<Option<Arc<dyn DataChannel>>>,
    conns: Mutex<HashMap<u16, Conn>>,
    next_id: AtomicU16,
    /// Host only: the local game port that new tunnel connections are forwarded to.
    target_port: Option<u16>,
    status: Mutex<String>,
    /// Files this side serves to the peer: sha1 hex -> path. Nothing else is ever sent.
    files: Mutex<HashMap<String, PathBuf>>,
    /// Requester side: running downloads by transfer id.
    transfers: Mutex<HashMap<u16, mpsc::Sender<DataChannelFrame>>>,
    next_transfer: AtomicU16,
    latency_ms: AtomicU32,
    sent: AtomicU64,
    received: AtomicU64,
    closed: AtomicBool,
    /// "connected" is reported only once both are true: data sent before the channel opens is lost.
    pc_up: AtomicBool,
    dc_open: AtomicBool,
    epoch: Instant,
}

impl Shared {
    fn new(target_port: Option<u16>) -> Arc<Self> {
        Arc::new(Self {
            dc: Mutex::new(None),
            conns: Mutex::new(HashMap::new()),
            next_id: AtomicU16::new(1),
            target_port,
            status: Mutex::new("connecting".into()),
            files: Mutex::new(HashMap::new()),
            transfers: Mutex::new(HashMap::new()),
            next_transfer: AtomicU16::new(1),
            latency_ms: AtomicU32::new(0),
            sent: AtomicU64::new(0),
            received: AtomicU64::new(0),
            closed: AtomicBool::new(false),
            pc_up: AtomicBool::new(false),
            dc_open: AtomicBool::new(false),
            epoch: Instant::now(),
        })
    }

    fn set_status(&self, s: &str) {
        *self.status.lock().unwrap() = s.to_string();
    }

    fn mark_ready(&self) {
        if self.pc_up.load(Ordering::SeqCst) && self.dc_open.load(Ordering::SeqCst) {
            self.set_status("connected");
        }
    }

    fn is_connected(&self) -> bool {
        *self.status.lock().unwrap() == "connected"
    }

    fn channel(&self) -> Option<Arc<dyn DataChannel>> {
        self.dc.lock().unwrap().clone()
    }

    async fn send(&self, frame: DataChannelFrame) {
        if let Some(dc) = self.channel() {
            let len = frame.payload.len() as u64;
            if dc.send(BytesMut::from(&frame.encode()[..])).await.is_ok() && frame.frame_type == FrameType::Data {
                self.sent.fetch_add(len, Ordering::Relaxed);
            }
        }
    }

    fn drop_conn(&self, id: u16) -> Option<Conn> {
        self.conns.lock().unwrap().remove(&id)
    }

    /// Registers a connection, or returns None when the tunnel already carries `MAX_CONNS`.
    fn register(self: &Arc<Self>, id: u16) -> Option<ConnParts> {
        let mut conns = self.conns.lock().unwrap();
        if conns.len() >= MAX_CONNS {
            return None;
        }
        let (tx, rx) = mpsc::channel(256);
        let cancel = Arc::new(Notify::new());
        conns.insert(id, Conn { tx: tx.clone(), cancel: cancel.clone() });
        Some((tx, rx, cancel))
    }

    /// Waits while the DataChannel still holds too much unsent data, so a fast local socket
    /// cannot pile up memory behind a slow network.
    async fn wait_for_send_room(&self) {
        let Some(dc) = self.channel() else { return };
        while dc.outstanding_bytes().await.unwrap_or(0) > SEND_HIGH_WATER && !self.closed.load(Ordering::Relaxed) {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    fn alloc_id(&self) -> Option<u16> {
        let conns = self.conns.lock().unwrap();
        (0..u16::MAX).find_map(|_| {
            let id = self.next_id.fetch_add(1, Ordering::Relaxed).max(1);
            (!conns.contains_key(&id)).then_some(id)
        })
    }
}

/// Pumps one TCP connection through the DataChannel until either side closes.
async fn run_conn(
    shared: Arc<Shared>,
    id: u16,
    mut rx: mpsc::Receiver<Vec<u8>>,
    cancel: Arc<Notify>,
    stream: std::io::Result<TcpStream>,
) {
    let stream = match stream {
        Ok(s) => s,
        Err(_) => {
            shared.drop_conn(id);
            shared.send(DataChannelFrame::new(id, FrameType::Close, 0, Vec::new())).await;
            return;
        }
    };
    let _ = stream.set_nodelay(true);
    let (mut rd, mut wr) = stream.into_split();
    // Ends when the connection is dropped from `conns`, after flushing what is queued.
    tokio::spawn(async move {
        while let Some(bytes) = rx.recv().await {
            if wr.write_all(&bytes).await.is_err() {
                break;
            }
        }
        let _ = wr.shutdown().await;
    });

    let mut buf = vec![0u8; CHUNK];
    let mut seq = 0u32;
    let mut closed_by_peer = false;
    loop {
        tokio::select! {
            read = rd.read(&mut buf) => match read {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    shared.wait_for_send_room().await;
                    shared.send(DataChannelFrame::new(id, FrameType::Data, seq, buf[..n].to_vec())).await;
                    seq = seq.wrapping_add(1);
                }
            },
            _ = cancel.notified() => { closed_by_peer = true; break; }
        }
    }
    shared.drop_conn(id);
    if !closed_by_peer {
        shared.send(DataChannelFrame::new(id, FrameType::Close, seq, Vec::new())).await;
    }
}

fn sha1_hex(digest: impl AsRef<[u8]>) -> String {
    digest.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

/// Provider: streams a whitelisted file as FileData frames; an empty seq-0 frame means refused.
async fn serve_file(shared: Arc<Shared>, id: u16, wanted: Vec<u8>) {
    let path = String::from_utf8(wanted)
        .ok()
        .and_then(|sha| shared.files.lock().unwrap().get(&sha.to_ascii_lowercase()).cloned());
    let opened = match path {
        Some(p) => match tokio::fs::File::open(&p).await {
            Ok(f) => f.metadata().await.ok().map(|m| (f, m.len())),
            Err(_) => None,
        },
        None => None,
    };
    let Some((mut file, size)) = opened else {
        shared.send(DataChannelFrame::new(id, FrameType::FileData, 0, Vec::new())).await;
        return;
    };
    shared.send(DataChannelFrame::new(id, FrameType::FileData, 0, size.to_be_bytes().to_vec())).await;
    let mut buf = vec![0u8; CHUNK];
    let mut seq = 1u32;
    loop {
        match file.read(&mut buf).await {
            Ok(0) => break,
            Ok(n) => {
                shared.wait_for_send_room().await;
                shared.send(DataChannelFrame::new(id, FrameType::FileData, seq, buf[..n].to_vec())).await;
                seq = seq.wrapping_add(1);
            }
            // The requester notices the shortfall and times out.
            Err(_) => break,
        }
    }
}

async fn next_frame(rx: &mut mpsc::Receiver<DataChannelFrame>) -> Option<DataChannelFrame> {
    tokio::time::timeout(FILE_STALL_TIMEOUT, rx.recv()).await.ok().flatten()
}

/// Requester: receives one file into `part`, checking order, size and sha1. Does not rename.
async fn receive_file(
    mut rx: mpsc::Receiver<DataChannelFrame>,
    sha1: &str,
    size: u64,
    part: &Path,
) -> Result<(), P2pError> {
    let bad = |m: &str| P2pError::FramingError(m.to_string());
    let head = next_frame(&mut rx).await.ok_or_else(|| bad("E_TRANSFER_INTERRUPTED"))?;
    let announced = <[u8; 8]>::try_from(head.payload.as_slice())
        .map(u64::from_be_bytes)
        .map_err(|_| bad("E_TRANSFER_REFUSED"))?;
    if announced != size {
        return Err(bad("E_TRANSFER_SIZE_MISMATCH"));
    }
    // Each write to a bare tokio File waits for the blocking pool; buffering them keeps the receive queue short.
    let mut out = tokio::io::BufWriter::with_capacity(1024 * 1024, tokio::fs::File::create(part).await?);
    let (mut hasher, mut got, mut seq) = (Sha1::new(), 0u64, 1u32);
    while got < size {
        let f = next_frame(&mut rx).await.ok_or_else(|| bad("E_TRANSFER_INTERRUPTED"))?;
        got += f.payload.len() as u64;
        if f.seq != seq || got > size {
            return Err(bad("E_TRANSFER_BAD_CHUNK"));
        }
        hasher.update(&f.payload);
        out.write_all(&f.payload).await?;
        seq += 1;
    }
    out.flush().await?;
    if sha1_hex(hasher.finalize()) != sha1.to_ascii_lowercase() {
        return Err(bad("E_TRANSFER_HASH_MISMATCH"));
    }
    Ok(())
}

async fn handle_message(shared: &Arc<Shared>, bytes: &[u8]) {
    let Ok(frame) = DataChannelFrame::decode(bytes) else { return };
    match frame.frame_type {
        FrameType::Data => {
            shared.received.fetch_add(frame.payload.len() as u64, Ordering::Relaxed);
            let id = frame.channel_id;
            let existing = shared.conns.lock().unwrap().get(&id).map(|c| c.tx.clone());
            let tx = match (existing, shared.target_port) {
                (Some(tx), _) => Some(tx),
                // Host: the first frame (seq 0) of a new id opens a connection to the local game. A later
                // frame for an unknown id is a leftover of a connection already closed: it must not reopen it.
                (None, Some(port)) if frame.seq == 0 => match shared.register(id) {
                    Some((tx, rx, cancel)) => {
                        let shared2 = shared.clone();
                        tokio::spawn(async move {
                            let stream = TcpStream::connect(("127.0.0.1", port)).await;
                            run_conn(shared2, id, rx, cancel, stream).await;
                        });
                        Some(tx)
                    }
                    None => {
                        shared.send(DataChannelFrame::new(id, FrameType::Close, 0, Vec::new())).await;
                        None
                    }
                },
                (None, _) => None,
            };
            if let Some(tx) = tx {
                // A full queue means the local socket cannot keep up: end that connection instead of
                // stalling every other connection behind it.
                if tx.try_send(frame.payload).is_err() {
                    if let Some(conn) = shared.drop_conn(id) {
                        conn.cancel.notify_one();
                    }
                    shared.send(DataChannelFrame::new(id, FrameType::Close, 0, Vec::new())).await;
                }
            }
        }
        FrameType::Close => {
            if let Some(conn) = shared.drop_conn(frame.channel_id) {
                conn.cancel.notify_one();
            }
        }
        FrameType::FileRequest => {
            tokio::spawn(serve_file(shared.clone(), frame.channel_id, frame.payload));
        }
        FrameType::FileData => {
            let id = frame.channel_id;
            let tx = shared.transfers.lock().unwrap().get(&id).cloned();
            if let Some(tx) = tx {
                let delivered = match tx.try_send(frame) {
                    Ok(()) => true,
                    // The disk is slower than the network for now (a slow CI disk, a busy machine): wait for it,
                    // up to the stall limit, rather than failing a transfer that is still healthy.
                    Err(mpsc::error::TrySendError::Full(frame)) => matches!(tokio::time::timeout(FILE_STALL_TIMEOUT, tx.send(frame)).await, Ok(Ok(()))),
                    Err(mpsc::error::TrySendError::Closed(_)) => false,
                };
                if !delivered {
                    shared.transfers.lock().unwrap().remove(&id);
                }
            }
        }
        FrameType::Ping => {
            shared.send(DataChannelFrame::new(0, FrameType::Pong, frame.seq, frame.payload)).await;
        }
        FrameType::Pong => {
            if let Ok(raw) = <[u8; 8]>::try_from(frame.payload.as_slice()) {
                let sent_at = u64::from_be_bytes(raw);
                let now = shared.epoch.elapsed().as_micros() as u64;
                let rtt_ms = (now.saturating_sub(sent_at) / 1000).max(1);
                shared.latency_ms.store(rtt_ms as u32, Ordering::Relaxed);
            }
        }
    }
}

/// Polls one DataChannel: handles messages and starts the latency ping once it opens.
fn attach_channel(shared: &Arc<Shared>, dc: Arc<dyn DataChannel>) {
    *shared.dc.lock().unwrap() = Some(dc.clone());
    let shared = shared.clone();
    // Must be its own task: the driver stalls if `poll()` is awaited inside an event callback.
    tokio::spawn(async move {
        while let Some(event) = dc.poll().await {
            match event {
                DataChannelEvent::OnOpen => {
                    shared.dc_open.store(true, Ordering::SeqCst);
                    shared.mark_ready();
                    let shared = shared.clone();
                    tokio::spawn(async move {
                        let mut seq = 0u32;
                        while !shared.closed.load(Ordering::Relaxed) {
                            let now = shared.epoch.elapsed().as_micros() as u64;
                            shared
                                .send(DataChannelFrame::new(0, FrameType::Ping, seq, now.to_be_bytes().to_vec()))
                                .await;
                            seq = seq.wrapping_add(1);
                            tokio::time::sleep(PING_INTERVAL).await;
                        }
                    });
                }
                DataChannelEvent::OnMessage(msg) => handle_message(&shared, &msg.data).await,
                DataChannelEvent::OnClose => break,
                _ => {}
            }
        }
    });
}

/// Feeds peer-connection events into the tunnel's shared state.
struct Handler {
    shared: Arc<Shared>,
    gathered: mpsc::Sender<()>,
}

#[async_trait::async_trait]
impl PeerConnectionEventHandler for Handler {
    async fn on_connection_state_change(&self, s: RTCPeerConnectionState) {
        self.shared.pc_up.store(s == RTCPeerConnectionState::Connected, Ordering::SeqCst);
        if s == RTCPeerConnectionState::Connected {
            self.shared.mark_ready();
            return;
        }
        self.shared.set_status(match s {
            RTCPeerConnectionState::Disconnected => "disconnected",
            RTCPeerConnectionState::Failed => "failed",
            RTCPeerConnectionState::Closed => "closed",
            _ => "connecting",
        });
    }

    async fn on_ice_gathering_state_change(&self, s: RTCIceGatheringState) {
        if s == RTCIceGatheringState::Complete {
            let _ = self.gathered.try_send(());
        }
    }

    async fn on_data_channel(&self, dc: Arc<dyn DataChannel>) {
        attach_channel(&self.shared, dc);
    }
}

/// Ports in `range` that can be bound right now. webrtc 0.21 has no port-range option, only exact
/// addresses, so the range is enforced by probing.
fn free_udp_ports(range: (u16, u16)) -> Vec<u16> {
    (range.0..=range.1).filter(|p| std::net::UdpSocket::bind(("0.0.0.0", *p)).is_ok()).collect()
}

type Peer = (Arc<dyn PeerConnection>, mpsc::Receiver<()>);

async fn new_peer(shared: &Arc<Shared>, stun: &StunTurnConfig) -> Result<Peer, P2pError> {
    let mut ice_servers = Vec::new();
    if !stun.stun_servers.is_empty() {
        ice_servers.push(RTCIceServer { urls: stun.stun_servers.clone(), ..Default::default() });
    }
    for turn in &stun.turn_servers {
        ice_servers.push(RTCIceServer {
            urls: vec![turn.url.clone()],
            username: turn.username.clone().unwrap_or_default(),
            credential: turn.credential.clone().unwrap_or_default(),
        });
    }
    let runtime = default_runtime().ok_or_else(|| rtc_err("E_RTC_CONNECTION_FAILED", "no runtime"))?;
    // The probe-to-bind gap can lose a port to another process: try the next free one.
    let mut last_err = "E_RTC_PORT_RANGE: no free UDP port".to_string();
    for port in free_udp_ports(UDP_PORT_RANGE) {
        let (gathered, gathered_rx) = mpsc::channel(1);
        let built = PeerConnectionBuilder::new()
            .with_configuration(RTCConfigurationBuilder::new().with_ice_servers(ice_servers.clone()).build())
            .with_handler(Arc::new(Handler { shared: shared.clone(), gathered }))
            .with_runtime(runtime.clone())
            .with_udp_addrs(vec![format!("0.0.0.0:{port}")])
            .build()
            .await;
        match built {
            Ok(pc) => return Ok((Arc::new(pc), gathered_rx)),
            Err(e) => last_err = format!("E_RTC_CONNECTION_FAILED: {e}"),
        }
    }
    Err(P2pError::WebRtcError(last_err))
}

/// Waits for ICE gathering and returns the full local description (candidates included).
async fn gathered_sdp(
    pc: &Arc<dyn PeerConnection>,
    gathered: &mut mpsc::Receiver<()>,
    desc: RTCSessionDescription,
) -> Result<String, P2pError> {
    pc.set_local_description(desc).await.map_err(|e| rtc_err("E_RTC_LOCAL_DESCRIPTION_FAILED", e))?;
    // A timeout still leaves usable host/srflx candidates gathered so far.
    let _ = tokio::time::timeout(SETUP_TIMEOUT, gathered.recv()).await;
    pc.local_description()
        .await
        .map(|d| d.sdp)
        .ok_or_else(|| P2pError::WebRtcError("E_RTC_NO_LOCAL_SDP".into()))
}

/// Point-in-time numbers of a running tunnel.
#[derive(Debug, Clone)]
pub struct TunnelStats {
    pub status: String,
    pub latency_ms: u32,
    pub bytes_sent: u64,
    pub bytes_received: u64,
}

pub struct Tunnel {
    pc: Arc<dyn PeerConnection>,
    shared: Arc<Shared>,
    accept_task: Option<tokio::task::JoinHandle<()>>,
    /// Guest only: the loopback port Minecraft connects to.
    pub local_port: Option<u16>,
    /// Guest only: data taken from the host's offer.
    pub peer_alias: Option<String>,
    pub peer_game_port: Option<u16>,
}

#[derive(Clone)]
pub struct FileFetcher(Arc<Shared>);

impl FileFetcher {
    pub async fn fetch(&self, sha1: &str, size: u64, dest: &Path) -> Result<(), P2pError> {
        let shared = &self.0;
        let (tx, rx) = mpsc::channel(256);
        let id = {
            let mut transfers = shared.transfers.lock().unwrap();
            let id = (0..u16::MAX)
                .map(|_| shared.next_transfer.fetch_add(1, Ordering::Relaxed).max(1))
                .find(|id| !transfers.contains_key(id))
                .ok_or_else(|| P2pError::FramingError("E_TRANSFER_TOO_MANY".into()))?;
            transfers.insert(id, tx);
            id
        };
        shared.send(DataChannelFrame::new(id, FrameType::FileRequest, 0, sha1.as_bytes().to_vec())).await;

        let mut part = dest.as_os_str().to_owned();
        part.push(".part");
        let part = PathBuf::from(part);
        let result = receive_file(rx, sha1, size, &part).await;
        shared.transfers.lock().unwrap().remove(&id);
        match result {
            Ok(()) => tokio::fs::rename(&part, dest).await.map_err(Into::into),
            Err(e) => {
                let _ = tokio::fs::remove_file(&part).await;
                Err(e)
            }
        }
    }
}

pub struct HostOffer {
    pub tunnel: Tunnel,
    pub offer_code: String,
}

pub struct GuestAnswer {
    pub tunnel: Tunnel,
    pub answer_code: String,
}

impl Tunnel {
    /// Host: creates the offer code to send to the friend.
    pub async fn create_host_offer(
        game_port: u16,
        alias: String,
        stun: &StunTurnConfig,
    ) -> Result<HostOffer, P2pError> {
        let shared = Shared::new(Some(game_port));
        let (pc, mut gathered) = new_peer(&shared, stun).await?;
        let dc = pc
            .create_data_channel("focusite", None)
            .await
            .map_err(|e| rtc_err("E_RTC_CHANNEL_FAILED", e))?;
        attach_channel(&shared, dc);

        let offer = pc.create_offer(None).await.map_err(|e| rtc_err("E_RTC_OFFER_FAILED", e))?;
        let sdp = gathered_sdp(&pc, &mut gathered, offer).await?;
        let offer_code = encode_offline_signal(&SignalEnvelope {
            version: 1,
            sdp_type: "offer".into(),
            sdp,
            alias: Some(alias),
            host_port: Some(game_port),
        })?;
        Ok(HostOffer {
            tunnel: Tunnel { pc, shared, accept_task: None, local_port: None, peer_alias: None, peer_game_port: None },
            offer_code,
        })
    }

    /// Host: applies the friend's answer code. Connection state follows from ICE.
    pub async fn apply_answer(&self, answer_code: &str) -> Result<(), P2pError> {
        let env = decode_offline_signal(answer_code)?;
        if env.sdp_type != "answer" {
            return Err(P2pError::SignalingFailed("E_ROOM_NOT_ANSWER_CODE".into()));
        }
        let desc = RTCSessionDescription::answer(env.sdp).map_err(|e| rtc_err("E_RTC_ANSWER_FAILED", e))?;
        self.pc.set_remote_description(desc).await.map_err(|e| rtc_err("E_RTC_ANSWER_FAILED", e))
    }

    /// Guest: takes the host's offer code, opens a loopback listener and returns the answer code.
    pub async fn accept_offer(
        offer_code: &str,
        local_port: u16,
        stun: &StunTurnConfig,
    ) -> Result<GuestAnswer, P2pError> {
        let env = decode_offline_signal(offer_code)?;
        if env.sdp_type != "offer" {
            return Err(P2pError::SignalingFailed("E_ROOM_NOT_OFFER_CODE".into()));
        }
        let offer = RTCSessionDescription::offer(env.sdp).map_err(|e| rtc_err("E_RTC_OFFER_APPLY_FAILED", e))?;

        let shared = Shared::new(None);
        let (pc, mut gathered) = new_peer(&shared, stun).await?;

        pc.set_remote_description(offer).await.map_err(|e| rtc_err("E_RTC_OFFER_APPLY_FAILED", e))?;
        let answer = pc.create_answer(None).await.map_err(|e| rtc_err("E_RTC_ANSWER_CREATE_FAILED", e))?;
        let sdp = gathered_sdp(&pc, &mut gathered, answer).await?;
        let answer_code = encode_offline_signal(&SignalEnvelope {
            version: 1,
            sdp_type: "answer".into(),
            sdp,
            alias: None,
            host_port: None,
        })?;

        let (listener, addr) = crate::tcp_proxy::LocalTcpProxy::new(local_port).bind().await?;
        let accept_task = tokio::spawn(accept_loop(listener, shared.clone()));

        Ok(GuestAnswer {
            tunnel: Tunnel {
                pc,
                shared,
                accept_task: Some(accept_task),
                local_port: Some(addr.port()),
                peer_alias: env.alias,
                peer_game_port: env.host_port,
            },
            answer_code,
        })
    }

    pub fn stats(&self) -> TunnelStats {
        TunnelStats {
            status: self.shared.status.lock().unwrap().clone(),
            latency_ms: self.shared.latency_ms.load(Ordering::Relaxed),
            bytes_sent: self.shared.sent.load(Ordering::Relaxed),
            bytes_received: self.shared.received.load(Ordering::Relaxed),
        }
    }

    /// Provider: replaces the set of files the peer may fetch (sha1 hex -> path). Anything else is refused.
    pub fn serve_files(&self, whitelist: HashMap<String, PathBuf>) {
        let lowered = whitelist.into_iter().map(|(k, v)| (k.to_ascii_lowercase(), v)).collect();
        *self.shared.files.lock().unwrap() = lowered;
    }

    /// Requester: downloads a file the peer serves, verifying size and sha1 before moving it to `dest`.
    pub async fn fetch_file(&self, sha1: &str, size: u64, dest: &Path) -> Result<(), P2pError> {
        self.fetcher().fetch(sha1, size, dest).await
    }

    /// A handle that can fetch files without borrowing the tunnel (so a registry lock need not be held).
    pub fn fetcher(&self) -> FileFetcher {
        FileFetcher(self.shared.clone())
    }

    pub async fn close(&mut self) {
        self.shared.closed.store(true, Ordering::Relaxed);
        if let Some(task) = self.accept_task.take() {
            task.abort();
        }
        let conns: Vec<Conn> = self.shared.conns.lock().unwrap().drain().map(|(_, c)| c).collect();
        for conn in conns {
            conn.cancel.notify_one();
        }
        let _ = self.pc.close().await;
        self.shared.set_status("closed");
    }
}

async fn accept_loop(listener: TcpListener, shared: Arc<Shared>) {
    while let Ok((stream, _)) = listener.accept().await {
        // Nothing to forward to until the peer connection is up: refuse so Minecraft shows an error at once.
        if !shared.is_connected() {
            continue;
        }
        let Some(id) = shared.alloc_id() else { continue };
        let Some((_tx, rx, cancel)) = shared.register(id) else { continue };
        tokio::spawn(run_conn(shared.clone(), id, rx, cancel, Ok(stream)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Two peers in one process: a fake game server on the host, a client going through the tunnel.
    #[tokio::test(flavor = "multi_thread")]
    async fn test_bytes_cross_the_tunnel_both_ways() {
        let game = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let game_port = game.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = game.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 64];
                    while let Ok(n) = s.read(&mut buf).await {
                        if n == 0 || s.write_all(&buf[..n]).await.is_err() {
                            break;
                        }
                    }
                });
            }
        });

        // No STUN: both peers are on this machine, host candidates are enough.
        let no_stun = StunTurnConfig { stun_servers: Vec::new(), turn_servers: Vec::new() };
        let host = Tunnel::create_host_offer(game_port, "Host".into(), &no_stun).await.unwrap();
        let guest = Tunnel::accept_offer(&host.offer_code, 0, &no_stun).await.unwrap();
        host.tunnel.apply_answer(&guest.answer_code).await.unwrap();

        for _ in 0..100 {
            if host.tunnel.stats().status == "connected" && guest.tunnel.stats().status == "connected" {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert_eq!(guest.tunnel.stats().status, "connected");
        assert_eq!(guest.tunnel.peer_game_port, Some(game_port));

        // Two parallel Minecraft-like connections must not mix up.
        let port = guest.tunnel.local_port.unwrap();
        for msg in [&b"hello through webrtc"[..], &b"second connection"[..]] {
            let mut client = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            client.write_all(msg).await.unwrap();
            let mut got = vec![0u8; msg.len()];
            tokio::time::timeout(Duration::from_secs(5), client.read_exact(&mut got)).await.unwrap().unwrap();
            assert_eq!(got, msg);
        }
        assert!(guest.tunnel.stats().bytes_sent > 0 && host.tunnel.stats().bytes_received > 0);

        // The tunnel carries at most MAX_CONNS connections; the next one is refused.
        let mut open = Vec::new();
        for _ in 0..MAX_CONNS {
            let mut c = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            c.write_all(b"x").await.unwrap();
            let mut one = [0u8; 1];
            tokio::time::timeout(Duration::from_secs(5), c.read_exact(&mut one)).await.unwrap().unwrap();
            open.push(c);
        }
        let mut extra = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let _ = extra.write_all(b"x").await;
        let mut one = [0u8; 1];
        let refused = tokio::time::timeout(Duration::from_secs(5), extra.read(&mut one)).await.unwrap();
        assert!(matches!(refused, Ok(0) | Err(_)), "connection beyond the cap must be closed");
        drop(open);

        let (mut h, mut g) = (host.tunnel, guest.tunnel);
        g.close().await;
        h.close().await;
    }

    #[test]
    fn test_free_udp_ports_skips_occupied_and_can_be_empty() {
        let range = (47600, 47603);
        let held: Vec<_> = (range.0..=range.1).map(|p| std::net::UdpSocket::bind(("0.0.0.0", p))).collect();
        if held.iter().all(|r| r.is_ok()) {
            assert!(free_udp_ports(range).is_empty(), "every port in the range is taken");
        }
        drop(held);
        let first = std::net::UdpSocket::bind(("0.0.0.0", 47600));
        if first.is_ok() {
            assert!(!free_udp_ports(range).contains(&47600));
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_tunnel_binds_only_inside_port_range() {
        let (host, guest) = connected_pair().await;
        let sdp = |code: &str| decode_offline_signal(code).unwrap().sdp;
        for sdp in [sdp(&host.offer_code), sdp(&guest.answer_code)] {
            let ports: Vec<u16> = sdp
                .lines()
                .filter(|l| l.starts_with("a=candidate:"))
                .filter_map(|l| l.split_whitespace().nth(5)?.parse().ok())
                .collect();
            assert!(!ports.is_empty());
            assert!(ports.iter().all(|p| (UDP_PORT_RANGE.0..=UDP_PORT_RANGE.1).contains(p)), "{ports:?}");
        }
        let (mut h, mut g) = (host.tunnel, guest.tunnel);
        g.close().await;
        h.close().await;
    }

    #[tokio::test]
    async fn test_wrong_code_kind_is_rejected() {
        let no_stun = StunTurnConfig { stun_servers: Vec::new(), turn_servers: Vec::new() };
        let host = Tunnel::create_host_offer(25565, "H".into(), &no_stun).await.unwrap();
        // An offer is not an answer.
        assert!(host.tunnel.apply_answer(&host.offer_code).await.is_err());
        // And an answer is not an offer.
        assert!(Tunnel::accept_offer("not-a-code", 0, &no_stun).await.is_err());
    }

    async fn connected_pair() -> (HostOffer, GuestAnswer) {
        let no_stun = StunTurnConfig { stun_servers: Vec::new(), turn_servers: Vec::new() };
        let host = Tunnel::create_host_offer(25565, "Host".into(), &no_stun).await.unwrap();
        let guest = Tunnel::accept_offer(&host.offer_code, 0, &no_stun).await.unwrap();
        host.tunnel.apply_answer(&guest.answer_code).await.unwrap();
        for _ in 0..100 {
            if host.tunnel.stats().status == "connected" && guest.tunnel.stats().status == "connected" {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert_eq!(guest.tunnel.stats().status, "connected");
        (host, guest)
    }

    /// A large file arrives intact and the sender's buffer stays near SEND_HIGH_WATER (back-pressure works).
    #[tokio::test(flavor = "multi_thread")]
    async fn test_large_file_transfer_keeps_send_buffer_bounded() {
        let dir = std::env::temp_dir().join(format!("focusite-big-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let data: Vec<u8> = (0..200 * 1024 * 1024usize).map(|i| (i * 7 % 253) as u8).collect();
        let src = dir.join("big.bin");
        std::fs::write(&src, &data).unwrap();
        let sha = sha1_hex(Sha1::digest(&data));

        let (host, guest) = connected_pair().await;
        host.tunnel.serve_files(HashMap::from([(sha.clone(), src)]));

        let peak = Arc::new(AtomicU64::new(0));
        let sampler = {
            let (shared, peak) = (host.tunnel.shared.clone(), peak.clone());
            tokio::spawn(async move {
                loop {
                    if let Some(dc) = shared.channel() {
                        peak.fetch_max(dc.outstanding_bytes().await.unwrap_or(0) as u64, Ordering::Relaxed);
                    }
                    tokio::time::sleep(Duration::from_millis(2)).await;
                }
            })
        };
        let out = dir.join("out.bin");
        let fetched = guest.tunnel.fetch_file(&sha, data.len() as u64, &out).await;
        sampler.abort();
        // The CI log is the only place this has failed (macOS), so say what state the connection was in.
        if let Err(e) = &fetched {
            eprintln!("fetch failed: {e}; host {:?}, guest {:?}", host.tunnel.stats(), guest.tunnel.stats());
        }
        fetched.unwrap();
        assert_eq!(std::fs::read(&out).unwrap().len(), data.len());
        let peak = peak.load(Ordering::Relaxed) as usize;
        assert!(peak < SEND_HIGH_WATER + 8 * CHUNK, "peak outstanding {peak}");

        let (mut h, mut g) = (host.tunnel, guest.tunnel);
        g.close().await;
        h.close().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A receiver that drains slowly holds the sender back instead of letting data pile up, and nothing is lost.
    #[tokio::test(flavor = "multi_thread")]
    async fn test_slow_receiver_holds_back_the_sender() {
        let dir = std::env::temp_dir().join(format!("focusite-slow-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        const SIZE: usize = 16 * 1024 * 1024;
        let data: Vec<u8> = (0..SIZE).map(|i| (i * 7 % 253) as u8).collect();
        let src = dir.join("slow.bin");
        std::fs::write(&src, &data).unwrap();
        let sha = sha1_hex(Sha1::digest(&data));

        let (host, guest) = connected_pair().await;
        host.tunnel.serve_files(HashMap::from([(sha.clone(), src)]));

        // Stands in for fetch_file's receiver, so the test controls how fast frames are taken.
        let (tx, mut rx) = mpsc::channel(1);
        let id = 1;
        guest.tunnel.shared.transfers.lock().unwrap().insert(id, tx);
        guest.tunnel.shared.send(DataChannelFrame::new(id, FrameType::FileRequest, 0, sha.into_bytes())).await;

        let mut next = async || tokio::time::timeout(Duration::from_secs(10), rx.recv()).await.unwrap().unwrap();
        assert_eq!(next().await.payload, (SIZE as u64).to_be_bytes());
        let (mut got, mut peak) = (Vec::with_capacity(SIZE), 0);
        let dc = host.tunnel.shared.channel().unwrap();
        for frame in 0.. {
            if got.len() >= SIZE {
                break;
            }
            got.extend(next().await.payload);
            if frame % 16 == 0 {
                peak = peak.max(dc.outstanding_bytes().await.unwrap());
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        }
        assert_eq!(got, data);
        // The lower bound shows the sender really was held back; without it a fast receiver would pass too.
        assert!(peak > SEND_HIGH_WATER / 2 && peak < SEND_HIGH_WATER + 8 * CHUNK, "peak outstanding {peak}");

        let (mut h, mut g) = (host.tunnel, guest.tunnel);
        g.close().await;
        h.close().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_file_transfer_whitelist_and_verification() {
        let dir = std::env::temp_dir().join(format!("focusite-ft-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // Spans several chunks and ends on a partial one.
        let data: Vec<u8> = (0..CHUNK * 3 + 123).map(|i| (i * 31 % 251) as u8).collect();
        let src = dir.join("loader.jar");
        std::fs::write(&src, &data).unwrap();
        let sha = sha1_hex(Sha1::digest(&data));
        std::fs::write(dir.join("secret.txt"), b"nope").unwrap();

        let (host, guest) = connected_pair().await;
        host.tunnel.serve_files(HashMap::from([(sha.clone(), src)]));

        let ok = dir.join("ok.jar");
        guest.tunnel.fetch_file(&sha, data.len() as u64, &ok).await.unwrap();
        assert_eq!(std::fs::read(&ok).unwrap(), data);
        assert!(!dir.join("ok.jar.part").exists());

        // Not on the whitelist, even though the file exists on the provider.
        let other = sha1_hex(Sha1::digest(b"nope"));
        let refused = dir.join("refused.bin");
        assert!(guest.tunnel.fetch_file(&other, 4, &refused).await.is_err());
        assert!(!refused.exists());

        // Size mismatch is rejected before anything is written.
        let wrong_size = dir.join("wrong-size.jar");
        assert!(guest.tunnel.fetch_file(&sha, data.len() as u64 + 1, &wrong_size).await.is_err());
        assert!(!wrong_size.exists() && !dir.join("wrong-size.jar.part").exists());

        // The provider serves content that does not match the sha1 it was whitelisted under.
        let liar = sha1_hex(Sha1::digest(b"something else"));
        host.tunnel.serve_files(HashMap::from([(liar.clone(), dir.join("loader.jar"))]));
        let bad = dir.join("bad.jar");
        assert!(guest.tunnel.fetch_file(&liar, data.len() as u64, &bad).await.is_err());
        assert!(!bad.exists() && !dir.join("bad.jar.part").exists());

        let (mut h, mut g) = (host.tunnel, guest.tunnel);
        g.close().await;
        h.close().await;
        let _ = std::fs::remove_dir_all(&dir);
    }
}
