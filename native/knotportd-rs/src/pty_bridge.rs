use serde::Serialize;
use serde_json::Value;
use std::io::{self, Read, Write};
#[cfg(unix)]
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

pub const PROTOCOL_VERSION: &str = "pty-bridge-v1";
pub const MAX_FRAME_PAYLOAD_BYTES: usize = 16 * 1024 * 1024;

pub const KIND_CMD_JSON: u8 = 0x01;
pub const KIND_CMD_WRITE: u8 = 0x02;
pub const KIND_EVT_JSON: u8 = 0x81;
pub const KIND_EVT_DATA: u8 = 0x82;

/// Default frame coalescing window (within the 5-16ms budget from the optimization plan).
pub const DEFAULT_COALESCE_WINDOW: Duration = Duration::from_millis(8);
/// Dual-watermark backpressure thresholds (100 KiB high / 5 KiB low).
pub const DEFAULT_HIGH_WATERMARK_BYTES: usize = 100 * 1024;
pub const DEFAULT_LOW_WATERMARK_BYTES: usize = 5 * 1024;

#[derive(Debug, Clone)]
pub struct WireFrame {
    pub kind: u8,
    pub payload: Vec<u8>,
}

/// Reads one `pty-bridge-v1` frame: `[u32 BE payload_len][u8 kind][payload]`.
pub fn read_frame<R: Read>(reader: &mut R) -> io::Result<Option<WireFrame>> {
    let mut header = [0u8; 5];
    let mut filled = 0usize;
    while filled < header.len() {
        match reader.read(&mut header[filled..]) {
            Ok(0) => {
                if filled == 0 {
                    return Ok(None);
                }
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "truncated pty-bridge-v1 frame header",
                ));
            }
            Ok(n) => filled += n,
            Err(ref err) if err.kind() == io::ErrorKind::Interrupted => continue,
            Err(err) => return Err(err),
        }
    }
    let len = u32::from_be_bytes([header[0], header[1], header[2], header[3]]) as usize;
    let kind = header[4];
    if len > MAX_FRAME_PAYLOAD_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("frame payload {len} exceeds {MAX_FRAME_PAYLOAD_BYTES}"),
        ));
    }
    let mut payload = vec![0u8; len];
    reader.read_exact(&mut payload)?;
    Ok(Some(WireFrame { kind, payload }))
}

pub fn write_raw_frame<W: Write>(writer: &mut W, kind: u8, payload: &[u8]) -> io::Result<()> {
    let len = u32::try_from(payload.len())
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "frame payload exceeds u32"))?;
    let mut header = [0u8; 5];
    header[..4].copy_from_slice(&len.to_be_bytes());
    header[4] = kind;
    writer.write_all(&header)?;
    writer.write_all(payload)?;
    writer.flush()
}

pub fn write_cmd_json<W: Write, T: Serialize>(writer: &mut W, value: &T) -> io::Result<()> {
    let bytes = serde_json::to_vec(value)
        .map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))?;
    write_raw_frame(writer, KIND_CMD_JSON, &bytes)
}

pub fn write_evt_data<W: Write>(
    writer: &mut W,
    pty_id: u32,
    fg_pgid: i32,
    data: &[u8],
) -> io::Result<()> {
    let payload_len = data
        .len()
        .checked_add(8)
        .and_then(|n| u32::try_from(n).ok())
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "data frame overflow"))?;
    let mut prefix = [0u8; 13];
    prefix[0..4].copy_from_slice(&payload_len.to_be_bytes());
    prefix[4] = KIND_EVT_DATA;
    prefix[5..9].copy_from_slice(&pty_id.to_be_bytes());
    prefix[9..13].copy_from_slice(&fg_pgid.to_be_bytes());
    writer.write_all(&prefix)?;
    writer.write_all(data)?;
    Ok(())
}

#[derive(Debug, Clone)]
pub struct CoalescedChunk {
    pub pty_id: u32,
    pub fg_pgid: i32,
    pub bytes: Vec<u8>,
    pub raw_frames_merged: usize,
    pub flush_latency_us: u64,
}

#[derive(Debug, Clone)]
pub enum PtyStreamEvent {
    Data(CoalescedChunk),
    Json(Value),
    Eof,
}

#[derive(Debug, Clone, Copy)]
pub struct BackpressureConfig {
    pub coalesce_window: Duration,
    pub high_watermark_bytes: usize,
    pub low_watermark_bytes: usize,
    pub max_coalesced_chunk_bytes: usize,
}

impl Default for BackpressureConfig {
    fn default() -> Self {
        Self {
            coalesce_window: DEFAULT_COALESCE_WINDOW,
            high_watermark_bytes: DEFAULT_HIGH_WATERMARK_BYTES,
            low_watermark_bytes: DEFAULT_LOW_WATERMARK_BYTES,
            max_coalesced_chunk_bytes: 64 * 1024,
        }
    }
}

#[derive(Debug, Default)]
pub struct BackpressureStats {
    pub high_watermark_pauses: AtomicU64,
    pub low_watermark_resumes: AtomicU64,
    pub raw_frames_read: AtomicU64,
    pub coalesced_frames_emitted: AtomicU64,
    pub total_data_bytes: AtomicU64,
}

struct WatermarkState {
    in_flight_bytes: usize,
    paused: bool,
    closed: bool,
}

#[derive(Clone)]
pub struct AckHandle {
    state: Arc<(Mutex<WatermarkState>, Condvar)>,
    low_watermark: usize,
    stats: Arc<BackpressureStats>,
}

impl AckHandle {
    /// Signals that the consumer (e.g., terminal renderer) finished writing `bytes` and releases
    /// backpressure credit; wakes the socket reader once buffered bytes fall to `low_watermark`.
    pub fn ack(&self, bytes: usize) {
        let (lock, cv) = &*self.state;
        let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
        guard.in_flight_bytes = guard.in_flight_bytes.saturating_sub(bytes);
        if guard.paused && guard.in_flight_bytes <= self.low_watermark {
            guard.paused = false;
            self.stats
                .low_watermark_resumes
                .fetch_add(1, Ordering::Relaxed);
            cv.notify_all();
        }
    }

    pub fn in_flight_bytes(&self) -> usize {
        let (lock, _) = &*self.state;
        lock.lock()
            .map(|g| g.in_flight_bytes)
            .unwrap_or_default()
    }
}

/// Coalescing + dual-watermark backpressure reader over any `pty-bridge-v1` byte stream (e.g. a
/// `knotport-terminal-host` Unix domain socket).
pub struct CoalescedPtyReader {
    rx: mpsc::Receiver<PtyStreamEvent>,
    ack: AckHandle,
    stats: Arc<BackpressureStats>,
    stop: Arc<AtomicBool>,
    on_stop: Option<Box<dyn FnOnce() + Send>>,
    reader_thread: Option<JoinHandle<()>>,
    coalescer_thread: Option<JoinHandle<()>>,
}

impl CoalescedPtyReader {
    pub fn start<R: Read + Send + 'static>(reader: R, cfg: BackpressureConfig) -> io::Result<Self> {
        Self::start_with_stop_hook(reader, cfg, None)
    }

    pub fn start_with_stop_hook<R: Read + Send + 'static>(
        reader: R,
        cfg: BackpressureConfig,
        on_stop: Option<Box<dyn FnOnce() + Send>>,
    ) -> io::Result<Self> {
        let state = Arc::new((
            Mutex::new(WatermarkState {
                in_flight_bytes: 0,
                paused: false,
                closed: false,
            }),
            Condvar::new(),
        ));
        let stats = Arc::new(BackpressureStats::default());
        let stop = Arc::new(AtomicBool::new(false));
        let (raw_tx, raw_rx) = mpsc::sync_channel::<WireFrame>(256);
        let (out_tx, out_rx) = mpsc::channel::<PtyStreamEvent>();

        let r_state = state.clone();
        let r_stats = stats.clone();
        let r_stop = stop.clone();
        let high = cfg.high_watermark_bytes.max(1024);
        let reader_thread = thread::Builder::new()
            .name("knotport-pty-rx".into())
            .spawn(move || {
                let mut buf_reader = io::BufReader::with_capacity(64 * 1024, reader);
                while !r_stop.load(Ordering::Acquire) {
                    // Dual-watermark backpressure: pause reading the Unix socket when in-flight
                    // bytes exceed high_watermark so kernel buffers apply natural backpressure.
                    {
                        let (lock, cv) = &*r_state;
                        let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
                        while !guard.closed && guard.in_flight_bytes >= high {
                            if !guard.paused {
                                guard.paused = true;
                                r_stats
                                    .high_watermark_pauses
                                    .fetch_add(1, Ordering::Relaxed);
                            }
                            guard = cv.wait(guard).unwrap_or_else(|e| e.into_inner());
                        }
                        if guard.closed {
                            break;
                        }
                    }

                    match read_frame(&mut buf_reader) {
                        Ok(Some(frame)) => {
                            if frame.kind == KIND_EVT_DATA && frame.payload.len() >= 8 {
                                let data_len = frame.payload.len() - 8;
                                r_stats.raw_frames_read.fetch_add(1, Ordering::Relaxed);
                                r_stats
                                    .total_data_bytes
                                    .fetch_add(data_len as u64, Ordering::Relaxed);
                                let (lock, _) = &*r_state;
                                let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
                                guard.in_flight_bytes =
                                    guard.in_flight_bytes.saturating_add(data_len);
                            }
                            if raw_tx.send(frame).is_err() {
                                break;
                            }
                        }
                        Ok(None) | Err(_) => break,
                    }
                }
            })?;

        let c_stats = stats.clone();
        let coalescer_thread = thread::Builder::new()
            .name("knotport-pty-coalesce".into())
            .spawn(move || {
                run_coalescer(raw_rx, out_tx, cfg, c_stats);
            })?;

        let ack = AckHandle {
            state,
            low_watermark: cfg.low_watermark_bytes,
            stats: stats.clone(),
        };

        Ok(Self {
            rx: out_rx,
            ack,
            stats,
            stop,
            on_stop,
            reader_thread: Some(reader_thread),
            coalescer_thread: Some(coalescer_thread),
        })
    }

    pub fn receiver(&self) -> &mpsc::Receiver<PtyStreamEvent> {
        &self.rx
    }

    pub fn ack_handle(&self) -> AckHandle {
        self.ack.clone()
    }

    pub fn stats(&self) -> &Arc<BackpressureStats> {
        &self.stats
    }

    pub fn shutdown(mut self) {
        self.stop_inner();
    }

    fn stop_inner(&mut self) {
        self.stop.store(true, Ordering::Release);
        {
            let (lock, cv) = &*self.ack.state;
            if let Ok(mut guard) = lock.lock() {
                guard.closed = true;
                cv.notify_all();
            }
        }
        // Unblock any blocking socket read before joining reader_thread so Drop never deadlocks.
        if let Some(hook) = self.on_stop.take() {
            hook();
        }
        if let Some(h) = self.reader_thread.take() {
            let _ = h.join();
        }
        if let Some(h) = self.coalescer_thread.take() {
            let _ = h.join();
        }
    }
}

impl Drop for CoalescedPtyReader {
    fn drop(&mut self) {
        self.stop_inner();
    }
}

fn run_coalescer(
    raw_rx: mpsc::Receiver<WireFrame>,
    out_tx: mpsc::Sender<PtyStreamEvent>,
    cfg: BackpressureConfig,
    stats: Arc<BackpressureStats>,
) {
    let mut pending_pty: Option<(u32, i32)> = None;
    let mut pending_buf: Vec<u8> = Vec::with_capacity(cfg.max_coalesced_chunk_bytes);
    let mut merged_count: usize = 0;
    let mut batch_started: Option<Instant> = None;

    let flush = |pending_pty: &mut Option<(u32, i32)>,
                 pending_buf: &mut Vec<u8>,
                 merged_count: &mut usize,
                 batch_started: &mut Option<Instant>|
     -> bool {
        if let Some((pty_id, fg_pgid)) = pending_pty.take() {
            let latency_us = batch_started
                .take()
                .map(|t| t.elapsed().as_micros() as u64)
                .unwrap_or(0);
            let bytes = std::mem::take(pending_buf);
            let frames = std::mem::take(merged_count);
            stats
                .coalesced_frames_emitted
                .fetch_add(1, Ordering::Relaxed);
            return out_tx
                .send(PtyStreamEvent::Data(CoalescedChunk {
                    pty_id,
                    fg_pgid,
                    bytes,
                    raw_frames_merged: frames,
                    flush_latency_us: latency_us,
                }))
                .is_ok();
        }
        true
    };

    loop {
        let next_frame = if let Some(started) = batch_started {
            let remaining = cfg.coalesce_window.saturating_sub(started.elapsed());
            if remaining.is_zero() {
                if !flush(
                    &mut pending_pty,
                    &mut pending_buf,
                    &mut merged_count,
                    &mut batch_started,
                ) {
                    return;
                }
                continue;
            }
            match raw_rx.recv_timeout(remaining) {
                Ok(frame) => Some(frame),
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if !flush(
                        &mut pending_pty,
                        &mut pending_buf,
                        &mut merged_count,
                        &mut batch_started,
                    ) {
                        return;
                    }
                    continue;
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => None,
            }
        } else {
            raw_rx.recv().ok()
        };

        let Some(frame) = next_frame else {
            let _ = flush(
                &mut pending_pty,
                &mut pending_buf,
                &mut merged_count,
                &mut batch_started,
            );
            let _ = out_tx.send(PtyStreamEvent::Eof);
            return;
        };

        match frame.kind {
            KIND_EVT_DATA if frame.payload.len() >= 8 => {
                let pty_id = u32::from_be_bytes(frame.payload[0..4].try_into().unwrap());
                let fg_pgid = i32::from_be_bytes(frame.payload[4..8].try_into().unwrap());
                let data = &frame.payload[8..];

                if let Some((cur_pty, _)) = pending_pty {
                    if (cur_pty != pty_id
                        || pending_buf.len() + data.len() > cfg.max_coalesced_chunk_bytes)
                        && !flush(
                            &mut pending_pty,
                            &mut pending_buf,
                            &mut merged_count,
                            &mut batch_started,
                        )
                    {
                        return;
                    }
                }
                if pending_pty.is_none() {
                    pending_pty = Some((pty_id, fg_pgid));
                    batch_started = Some(Instant::now());
                } else {
                    pending_pty = Some((pty_id, fg_pgid));
                }
                pending_buf.extend_from_slice(data);
                merged_count += 1;

                if pending_buf.len() >= cfg.max_coalesced_chunk_bytes
                    && !flush(
                        &mut pending_pty,
                        &mut pending_buf,
                        &mut merged_count,
                        &mut batch_started,
                    )
                {
                    return;
                }
            }
            KIND_EVT_JSON => {
                if !flush(
                    &mut pending_pty,
                    &mut pending_buf,
                    &mut merged_count,
                    &mut batch_started,
                ) {
                    return;
                }
                if let Ok(val) = serde_json::from_slice::<Value>(&frame.payload) {
                    if out_tx.send(PtyStreamEvent::Json(val)).is_err() {
                        return;
                    }
                }
            }
            _ => {}
        }
    }
}

/// Client connected directly to `knotport-terminal-host` over its Unix domain socket using
/// `pty-bridge-v1` (bypassing Node/V8 completely).
#[cfg(unix)]
pub struct PtyBridgeClient {
    writer: Mutex<io::BufWriter<UnixStream>>,
    reader: CoalescedPtyReader,
    next_id: AtomicUsize,
}

#[cfg(unix)]
impl PtyBridgeClient {
    pub fn connect_unix(
        socket_path: &Path,
        token: &str,
        cfg: BackpressureConfig,
    ) -> io::Result<Self> {
        let stream = UnixStream::connect(socket_path)?;
        let read_half = stream.try_clone()?;
        let shutdown_half = stream.try_clone()?;
        let mut writer = io::BufWriter::new(stream);
        write_cmd_json(
            &mut writer,
            &serde_json::json!({
                "id": 1,
                "op": "hello",
                "token": token,
                "claimController": true,
                "startBuffered": false,
            }),
        )?;
        let reader = CoalescedPtyReader::start_with_stop_hook(
            read_half,
            cfg,
            Some(Box::new(move || {
                let _ = shutdown_half.shutdown(std::net::Shutdown::Both);
            })),
        )?;
        Ok(Self {
            writer: Mutex::new(writer),
            reader,
            next_id: AtomicUsize::new(2),
        })
    }

    pub fn send_json_command(&self, mut cmd: Value) -> io::Result<u64> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) as u64;
        if let Some(obj) = cmd.as_object_mut() {
            obj.insert("id".into(), Value::from(id));
        }
        let mut guard = self.writer.lock().unwrap_or_else(|e| e.into_inner());
        write_cmd_json(&mut *guard, &cmd)?;
        Ok(id)
    }

    pub fn write_pty_input(&self, pty_id: u32, data: &[u8]) -> io::Result<()> {
        let mut payload = Vec::with_capacity(4 + data.len());
        payload.extend_from_slice(&pty_id.to_be_bytes());
        payload.extend_from_slice(data);
        let mut guard = self.writer.lock().unwrap_or_else(|e| e.into_inner());
        write_raw_frame(&mut *guard, KIND_CMD_WRITE, &payload)
    }

    pub fn receiver(&self) -> &mpsc::Receiver<PtyStreamEvent> {
        self.reader.receiver()
    }

    pub fn ack_handle(&self) -> AckHandle {
        self.reader.ack_handle()
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::net::UnixListener;

    #[test]
    fn coalesces_frames_and_enforces_dual_watermark_backpressure_over_unix_socket() {
        let dir = tempfile::TempDir::new().unwrap();
        let sock = dir.path().join("pty-bridge.sock");
        let listener = UnixListener::bind(&sock).unwrap();

        let total_to_send = 512 * 1024usize;
        let chunk_size = 4 * 1024usize;
        let server_thread = thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let mut writer = io::BufWriter::with_capacity(64 * 1024, stream);
            let payload = vec![b'A'; chunk_size];
            let mut sent = 0usize;
            while sent < total_to_send {
                write_evt_data(&mut writer, 1, 100, &payload).unwrap();
                sent += chunk_size;
            }
            writer.flush().unwrap();
        });

        let client_stream = UnixStream::connect(&sock).unwrap();
        let cfg = BackpressureConfig {
            coalesce_window: Duration::from_millis(6),
            high_watermark_bytes: 64 * 1024,
            low_watermark_bytes: 8 * 1024,
            max_coalesced_chunk_bytes: 32 * 1024,
        };
        let reader = CoalescedPtyReader::start(client_stream, cfg).unwrap();
        let ack = reader.ack_handle();

        let mut received = 0usize;
        let mut chunks = 0usize;
        loop {
            match reader.receiver().recv_timeout(Duration::from_secs(10)).unwrap() {
                PtyStreamEvent::Data(chunk) => {
                    assert_eq!(chunk.pty_id, 1);
                    assert_eq!(chunk.fg_pgid, 100);
                    received += chunk.bytes.len();
                    chunks += 1;
                    // Acknowledge after consuming so low-watermark resumes socket reader.
                    ack.ack(chunk.bytes.len());
                }
                PtyStreamEvent::Json(_) => {}
                PtyStreamEvent::Eof => break,
            }
        }

        server_thread.join().unwrap();
        assert_eq!(received, total_to_send);
        assert!(
            chunks < total_to_send / chunk_size,
            "expected frame coalescing (chunks={chunks}, raw_frames={})",
            total_to_send / chunk_size
        );
        assert_eq!(ack.in_flight_bytes(), 0);
        reader.shutdown();
    }

    #[test]
    fn dropping_pty_bridge_client_with_live_peer_does_not_deadlock() {
        let dir = tempfile::TempDir::new().unwrap();
        let sock = dir.path().join("pty-drop-test.sock");
        let listener = UnixListener::bind(&sock).unwrap();

        // Keep server connection open without sending EOF so only client-side socket shutdown
        // can unblock the reader thread on drop.
        let (done_tx, done_rx) = mpsc::channel::<()>();
        let server_thread = thread::spawn(move || {
            let (_stream, _) = listener.accept().unwrap();
            let _ = done_rx.recv_timeout(Duration::from_secs(5));
        });

        let client = PtyBridgeClient::connect_unix(&sock, "tok", BackpressureConfig::default())
            .expect("connect");

        let (dropped_tx, dropped_rx) = mpsc::channel();
        thread::spawn(move || {
            drop(client);
            let _ = dropped_tx.send(());
        });

        dropped_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("PtyBridgeClient::drop must not deadlock while server socket stays open");

        let _ = done_tx.send(());
        server_thread.join().unwrap();
    }
}
