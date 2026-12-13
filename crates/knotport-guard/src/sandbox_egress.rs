use std::future::Future;
use std::io;
use std::net::{Ipv4Addr, TcpListener as StdTcpListener};
use std::os::unix::net::UnixListener as StdUnixListener;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus};
use std::sync::Arc;
use std::thread::{self, JoinHandle};

use tokio::net::{TcpListener, TcpStream, UnixListener, UnixStream};
use tokio::runtime::{Builder, Runtime};
use tokio::sync::{oneshot, Semaphore};

pub const GUEST_SOCKET: &str = "/knotport-egress.sock";

struct Relay {
    shutdown: Option<oneshot::Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl Relay {
    fn start(
        runtime: Runtime,
        serve: impl Future<Output = ()> + Send + 'static,
    ) -> io::Result<Self> {
        let (shutdown, stop) = oneshot::channel();
        let thread = thread::Builder::new()
            .name("sandbox-egress".into())
            .spawn(move || {
                runtime.block_on(async {
                    tokio::select! { _ = serve => {}, _ = stop => {} }
                });
            })?;
        Ok(Self {
            shutdown: Some(shutdown),
            thread: Some(thread),
        })
    }
}

impl Drop for Relay {
    fn drop(&mut self) {
        drop(self.shutdown.take());
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

pub(crate) struct HostRelay {
    _relay: Relay,
    _directory: tempfile::TempDir,
    pub socket: PathBuf,
}

impl HostRelay {
    pub fn start(port: u16) -> io::Result<Self> {
        if port == 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "sandbox egress proxy port must be nonzero",
            ));
        }
        let directory = tempfile::Builder::new()
            .prefix("knotport-egress-")
            .tempdir_in("/tmp")?;
        let socket = directory.path().join("proxy.sock");
        let listener = StdUnixListener::bind(&socket)?;
        listener.set_nonblocking(true)?;
        let runtime = Builder::new_current_thread().enable_all().build()?;
        let listener = {
            let _enter = runtime.enter();
            UnixListener::from_std(listener)?
        };
        let relay = Relay::start(runtime, async move {
            let connections = Arc::new(Semaphore::new(64));
            while let Ok((mut client, _)) = listener.accept().await {
                let Ok(slot) = connections.clone().try_acquire_owned() else {
                    continue;
                };
                tokio::spawn(async move {
                    let _slot = slot;
                    if let Ok(mut upstream) = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await
                    {
                        let _ = tokio::io::copy_bidirectional(&mut client, &mut upstream).await;
                    }
                });
            }
        })?;
        Ok(Self {
            _relay: relay,
            _directory: directory,
            socket,
        })
    }
}

/// Keeps proxy settings compatible with the host while the workload uses a private network namespace.
pub fn run_guest(port: u16, program: &str, args: &[String]) -> io::Result<ExitStatus> {
    let listener = StdTcpListener::bind((Ipv4Addr::LOCALHOST, port))?;
    listener.set_nonblocking(true)?;
    let runtime = Builder::new_current_thread().enable_all().build()?;
    let listener = {
        let _enter = runtime.enter();
        TcpListener::from_std(listener)?
    };
    let _relay = Relay::start(runtime, async move {
        while let Ok((mut client, _)) = listener.accept().await {
            tokio::spawn(async move {
                if let Ok(mut upstream) = UnixStream::connect(Path::new(GUEST_SOCKET)).await {
                    let _ = tokio::io::copy_bidirectional(&mut client, &mut upstream).await;
                }
            });
        }
    })?;
    Command::new(program).args(args).status()
}
