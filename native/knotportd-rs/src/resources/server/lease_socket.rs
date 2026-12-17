//! One command per connection. A subscription reads both historical and live
//! rows from the WAL. The watch channel only wakes readers and may coalesce.
use super::{now_ms, IO_TIMEOUT, LIMIT};
use knotportd_rs::leases::{Error, Fence, Ledger, Mutation};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    fs, io,
    os::unix::fs::{DirBuilderExt, MetadataExt},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::UnixStream,
    sync::watch,
    time::timeout,
};

#[derive(Deserialize)]
#[serde(
    tag = "op",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(super) enum Request {
    ClaimController {
        controller: String,
    },
    Mutate {
        fence: Fence,
        mutation: Mutation,
    },
    Checkpoint {
        fence: Fence,
        seq: i64,
        gap: bool,
    },
    ListLeases {
        ids: Option<Vec<String>>,
        after: Option<String>,
    },
    SubscribeEvents {
        #[serde(alias = "after_seq")]
        after_seq: i64,
        #[serde(alias = "ledger_id")]
        ledger_id: Option<String>,
    },
}

#[derive(Clone)]
pub(super) struct LeaseService {
    dir: Arc<PathBuf>,
    db: Arc<Mutex<Option<Ledger>>>,
    wake: watch::Sender<()>,
}

fn open(dir: &Path) -> io::Result<Ledger> {
    if !dir.is_absolute() {
        return Err(io::Error::other("absolute ledger directory required"));
    }
    if let Err(error) = fs::DirBuilder::new().mode(0o700).create(dir) {
        if error.kind() != io::ErrorKind::AlreadyExists {
            return Err(error);
        }
    }
    let info = fs::symlink_metadata(dir)?;
    // SAFETY: geteuid has no arguments or side effects.
    if !info.is_dir() || info.uid() != unsafe { libc::geteuid() } || info.mode() & 0o777 != 0o700 {
        return Err(io::Error::other("private ledger directory required"));
    }
    Ledger::open(&dir.canonicalize()?.join("leases.sqlite")).map_err(io::Error::other)
}

async fn send(stream: &mut UnixStream, value: impl Serialize) -> io::Result<()> {
    let mut frame = serde_json::to_vec(&value)?;
    frame.push(b'\n');
    if frame.len() > LIMIT {
        return Err(io::Error::other("oversized lease frame"));
    }
    timeout(IO_TIMEOUT, stream.write_all(&frame)).await?
}

impl LeaseService {
    pub(super) fn new(dir: PathBuf) -> Self {
        Self {
            dir: Arc::new(dir),
            db: Arc::default(),
            wake: watch::channel(()).0,
        }
    }

    async fn run<T: Send + 'static>(
        &self,
        action: impl FnOnce(&mut Ledger) -> Result<T, Error> + Send + 'static,
    ) -> io::Result<T> {
        let service = self.clone();
        tokio::task::spawn_blocking(move || {
            let mut guard = service
                .db
                .lock()
                .map_err(|_| io::Error::other("ledger unavailable"))?;
            let db = match guard.as_mut() {
                Some(db) => db,
                None => guard.insert(open(&service.dir)?),
            };
            action(db).map_err(io::Error::other)
        })
        .await
        .map_err(io::Error::other)?
    }

    pub(super) async fn serve(&self, mut stream: UnixStream, request: Request) -> io::Result<()> {
        if let Err(error) = self.handle(&mut stream, request).await {
            let code = error
                .get_ref()
                .and_then(|e| e.downcast_ref::<Error>())
                .map_or_else(|| "ledger_unavailable".to_string(), ToString::to_string);
            send(&mut stream, json!({"error":code})).await?;
        }
        Ok(())
    }

    async fn handle(&self, stream: &mut UnixStream, request: Request) -> io::Result<()> {
        match request {
            Request::ClaimController { controller } => {
                let response = self.run(move |db| db.claim(&controller)).await?;
                send(stream, response).await
            }
            Request::Checkpoint { fence, seq, gap } => {
                self.run(move |db| db.checkpoint(&fence, seq, gap)).await?;
                send(stream, json!({"seq":seq})).await
            }
            Request::Mutate { fence, mutation } => {
                let wake = self.wake.clone();
                let response = self
                    .run(move |db| {
                        let receipt = db.mutate(&fence, mutation, now_ms())?;
                        if receipt.changed > 0 {
                            wake.send_replace(());
                        }
                        Ok(json!({"changed":receipt.changed,"next":receipt.next,"seq":db.seq()?}))
                    })
                    .await?;
                send(stream, response).await
            }
            Request::ListLeases { ids, after } => {
                let mut snapshot = self
                    .run(move |db| db.snapshot(ids.as_deref(), after.as_deref()))
                    .await?;
                for lease in snapshot.leases.drain(..) {
                    send(stream, json!({"lease":lease})).await?;
                }
                send(stream, snapshot).await
            }
            Request::SubscribeEvents {
                mut after_seq,
                ledger_id,
            } => {
                let ledger_id = match ledger_id {
                    None if after_seq == 0 => Some(self.run(|db| Ok(db.id.clone())).await?),
                    other => other,
                };
                let mut wake = self.wake.subscribe();
                let mut buf = [0u8; 1];
                loop {
                    wake.borrow_and_update();
                    let id = ledger_id.clone();
                    let batch = self
                        .run(move |db| db.replay(after_seq, id.as_deref()))
                        .await?;
                    if batch.is_empty() {
                        send(stream, json!({"through":after_seq})).await?;
                        tokio::select! {
                            _ = stream.read(&mut buf) => return Ok(()),
                            _ = wake.changed() => (),
                            _ = tokio::time::sleep(Duration::from_secs(1)) => (),
                        }
                    } else {
                        for event in batch {
                            send(stream, &event).await?;
                            after_seq = event.seq;
                        }
                    }
                }
            }
        }
    }
}
