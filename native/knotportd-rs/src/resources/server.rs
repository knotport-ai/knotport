mod lease_socket;
use knotport_resource::{disk, process_tree, Host, Monitor, Power};
use lease_socket::{LeaseService, Request};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, ErrorKind};
use std::os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};
use tokio::sync::{watch, Semaphore};
use tokio::time::timeout;

const LIMIT: usize = 256 * 1024;
const IO_TIMEOUT: Duration = Duration::from_secs(3);
const CAPABILITY: &str = "resourceTelemetry";
const MAX_CLIENTS: usize = 32;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Hello {
    v: u32,
    capability: String,
    #[serde(default)]
    active: bool,
    workspace: Option<PathBuf>,
    request: Option<Request>,
}

#[derive(Default, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Sample {
    v: u8,
    seq: u64,
    started_at_ms: u64,
    sampled_at_ms: u64,
    stale: bool,
    sleeping: bool,
    host: Host,
    power: Power,
    probe_micros: u64,
    resident_bytes: u64,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

struct Endpoint {
    path: PathBuf,
    _lock: File,
}

impl Drop for Endpoint {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

fn bind(path: PathBuf) -> io::Result<(Endpoint, UnixListener)> {
    let dir = path
        .parent()
        .filter(|p| p.is_absolute())
        .ok_or_else(|| io::Error::other("absolute socket path required"))?;
    if let Err(e) = fs::DirBuilder::new().mode(0o700).create(dir) {
        if e.kind() != ErrorKind::AlreadyExists {
            return Err(e);
        }
    }
    let meta = fs::symlink_metadata(dir)?;
    // SAFETY: geteuid takes no arguments.
    let uid = unsafe { libc::geteuid() };
    if !meta.is_dir() || meta.uid() != uid || meta.mode() & 0o777 != 0o700 {
        return Err(io::Error::new(
            ErrorKind::PermissionDenied,
            "private 0700 directory required",
        ));
    }
    let lock = File::options()
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(dir.join("resources.lock"))?;
    lock.try_lock()?;
    match fs::symlink_metadata(&path) {
        Ok(m) if m.file_type().is_socket() && m.uid() == uid => fs::remove_file(&path)?,
        Ok(_) => return Err(io::Error::other("refusing to replace non-resource socket")),
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    let listener = UnixListener::bind(&path)?;
    let endpoint = Endpoint { path, _lock: lock };
    fs::set_permissions(&endpoint.path, fs::Permissions::from_mode(0o600))?;
    Ok((endpoint, listener))
}

async fn handshake(stream: &mut UnixStream) -> io::Result<Hello> {
    let mut line = Vec::new();
    BufReader::new(stream.take((LIMIT + 1) as u64))
        .read_until(b'\n', &mut line)
        .await?;
    if line.len() > LIMIT || line.last() != Some(&b'\n') {
        return Err(io::Error::other("invalid frame"));
    }
    let hello: Hello = serde_json::from_slice(&line)?;
    if hello.v == 1 && hello.capability == "resourceLeases" && hello.request.is_some() {
        return Ok(hello);
    }
    if hello.request.is_some()
        || hello.v != 1
        || hello.capability != CAPABILITY
        || hello.workspace.as_ref().is_some_and(|p| !p.is_absolute())
    {
        return Err(io::Error::other("unsupported telemetry request"));
    }
    stream
        .write_all(b"{\"v\":1,\"capability\":\"resourceTelemetry\"}\n")
        .await?;
    Ok(hello)
}

async fn stream_samples(
    mut stream: UnixStream,
    mut samples: watch::Receiver<Sample>,
    active: Arc<Semaphore>,
    workspace: PathBuf,
    leases: LeaseService,
) -> io::Result<()> {
    let hello = timeout(IO_TIMEOUT, handshake(&mut stream)).await??;
    if let Some(request) = hello.request {
        return leases.serve(stream, request).await;
    }
    let _active = if hello.active {
        Some(active.try_acquire().map_err(io::Error::other)?)
    } else {
        None
    };
    let path = hello.workspace.unwrap_or(workspace);
    let mut buf = [0u8; 1];
    samples.mark_changed();
    loop {
        tokio::select! {
            _ = stream.read(&mut buf) => return Ok(()),
            changed = samples.changed() => changed.map_err(io::Error::other)?,
        }
        let mut sample = samples.borrow_and_update().clone();
        if sample.seq == 0 {
            continue;
        }
        let start = Instant::now();
        let volume = path.clone();
        match tokio::task::spawn_blocking(move || disk(&volume))
            .await
            .map_err(io::Error::other)?
        {
            Ok(d) => sample.host.disk = d,
            Err(_) => sample.stale = true,
        }
        sample.probe_micros += start.elapsed().as_micros() as u64;
        sample.stale |= now_ms().saturating_sub(sample.sampled_at_ms) > 3000;
        let mut frame = serde_json::to_vec(&sample)?;
        frame.push(b'\n');
        if frame.len() > LIMIT {
            return Err(io::Error::other("oversized telemetry"));
        }
        timeout(IO_TIMEOUT, stream.write_all(&frame)).await??;
    }
}

async fn accept(
    listener: UnixListener,
    samples: watch::Receiver<Sample>,
    clients: Arc<Semaphore>,
    active: Arc<Semaphore>,
    workspace: PathBuf,
    leases: LeaseService,
) -> io::Result<()> {
    loop {
        let (stream, _) = listener.accept().await?;
        // SAFETY: geteuid takes no arguments. Tokio obtains credentials from the connected peer.
        let uid = unsafe { libc::geteuid() };
        if !stream.peer_cred().is_ok_and(|cred| cred.uid() == uid) {
            continue;
        }
        let Ok(slot) = clients.clone().try_acquire_owned() else {
            continue;
        };
        let client = stream_samples(
            stream,
            samples.clone(),
            active.clone(),
            workspace.clone(),
            leases.clone(),
        );
        tokio::spawn(async move {
            let _slot = slot;
            let _ = client.await;
        });
    }
}

pub fn serve(args: &[String]) -> io::Result<()> {
    let mut path = None;
    let mut lease_dir = None;
    let mut workspace = std::env::current_dir()?;
    for pair in args.chunks(2) {
        match pair {
            [key, value] if key == "--socket" => path = Some(PathBuf::from(value)),
            [key, value] if key == "--lease-dir" => lease_dir = Some(PathBuf::from(value)),
            [key, value] if key == "--workspace" => workspace = PathBuf::from(value),
            _ => {
                return Err(io::Error::other(
                    "expected --socket <path> [--workspace <path>] [--lease-dir <path>]",
                ))
            }
        }
    }
    let (endpoint, listener) = bind(path.ok_or_else(|| io::Error::other("missing --socket"))?)?;
    let leases =
        LeaseService::new(lease_dir.unwrap_or_else(|| endpoint.path.with_file_name("leases")));
    let mut monitor = Monitor::start().map_err(io::Error::other)?;
    let clients = Arc::new(Semaphore::new(MAX_CLIENTS));
    let active = Arc::new(Semaphore::new(MAX_CLIENTS));
    let mut sample = Sample {
        v: 1,
        started_at_ms: now_ms(),
        ..Default::default()
    };
    let (tx, rx) = watch::channel(sample.clone());
    let server = tokio::spawn(accept(
        listener,
        rx,
        clients.clone(),
        active.clone(),
        workspace,
        leases,
    ));
    let mut last_client = Instant::now();
    loop {
        if server.is_finished() {
            return Err(io::Error::other("resource listener stopped"));
        }
        if clients.available_permits() < MAX_CLIENTS {
            last_client = Instant::now();
        }
        if last_client.elapsed() >= Duration::from_secs(30) {
            server.abort();
            return Ok(());
        }
        let start = Instant::now();
        sample.seq += 1;
        let paused = sample.sleeping
            || (sample.sampled_at_ms > 0 && now_ms().saturating_sub(sample.sampled_at_ms) > 3000);
        if paused {
            monitor.reset();
        }
        sample.sleeping = monitor.sleeping();
        sample.stale = true;
        if !sample.sleeping {
            if let Ok((host, power)) = monitor.sample() {
                sample.stale = paused || (sample.seq > 1 && host.cpu_busy_pct.is_none());
                sample.host = host;
                sample.power = power;
                sample.sampled_at_ms = now_ms();
            }
        }
        sample.resident_bytes =
            process_tree(std::process::id() as i32).map_or(0, |tree| tree.resident_bytes);
        sample.probe_micros = start.elapsed().as_micros() as u64;
        tx.send_replace(sample.clone());
        loop {
            let period = if active.available_permits() < MAX_CLIENTS {
                Duration::from_millis(500)
            } else {
                Duration::from_secs(1)
            };
            let Some(remaining) = period.checked_sub(start.elapsed()) else {
                break;
            };
            monitor.wait(remaining);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn directory_socket_and_exclusive_lock() {
        let base = tempfile::tempdir_in("/tmp").expect("temporary root");
        let dir = base.path().join("private");
        let path = dir.join("r");
        let (endpoint, _listener) = bind(path.clone()).expect("bind");
        assert_eq!(fs::metadata(&dir).expect("directory").mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(&path).expect("socket").mode() & 0o777, 0o600);
        assert!(bind(path.clone()).is_err());
        assert!(path.exists());
        drop(endpoint);
        assert!(!path.exists());
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).expect("make non-private");
        assert!(bind(path).is_err());
    }

    #[tokio::test]
    async fn rejects_incompatible_and_oversized_hellos() {
        for data in [
            b"{\"v\":2,\"capability\":\"resourceTelemetry\"}\n".to_vec(),
            b"{\"v\":1,\"capability\":\"control\"}\n".to_vec(),
            vec![b'x'; LIMIT + 1],
        ] {
            let (mut peer, mut server) = UnixStream::pair().expect("pair");
            let (result, _) = tokio::join!(handshake(&mut server), peer.write_all(&data));
            assert!(result.is_err());
        }
    }
}
