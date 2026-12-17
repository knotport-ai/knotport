#![cfg(target_os = "macos")]

use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    os::unix::net::UnixStream,
    path::PathBuf,
    process::{Child, Command, Stdio},
    thread::sleep,
    time::Duration,
};

struct Daemon {
    child: Child,
    socket: PathBuf,
}
impl Daemon {
    fn start(socket: PathBuf, dir: PathBuf) -> Self {
        let child = Command::new(env!("CARGO_BIN_EXE_knotportd-rs"))
            .args(["resources", "--socket"])
            .arg(&socket)
            .arg("--lease-dir")
            .arg(dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .spawn()
            .expect("daemon");
        Self { child, socket }
    }
    fn connect(&self, request: Value) -> BufReader<UnixStream> {
        for _ in 0..200 {
            if let Ok(mut socket) = UnixStream::connect(&self.socket) {
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .expect("timeout");
                writeln!(
                    socket,
                    "{}",
                    json!({"v":1,"capability":"resourceLeases","request":request})
                )
                .expect("request");
                return BufReader::new(socket);
            }
            sleep(Duration::from_millis(20));
        }
        panic!("daemon did not bind");
    }
    fn call(&self, request: Value) -> Value {
        read(&mut self.connect(request))
    }
}
impl Drop for Daemon {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn read(reader: &mut BufReader<UnixStream>) -> Value {
    let mut line = String::new();
    reader.read_line(&mut line).expect("read");
    serde_json::from_str(&line).expect("lease frame")
}

#[test]
fn committed_events_survive_socket_disconnect_and_daemon_crash() {
    let dir = tempfile::tempdir_in("/tmp").expect("test root");
    let start = || Daemon::start(dir.path().join("socket/r"), dir.path().join("ledger"));
    let daemon = start();
    let claim = json!({"op":"claim_controller","controller":"first"});
    let response = daemon.call(claim.clone());
    assert_eq!(response["generation"], 1);
    let events =
        |seq| json!({"op":"subscribe_events","ledgerId":response["ledgerId"],"afterSeq":seq});
    let mutate = |mutation: Value| json!({"op":"mutate","fence":{"controller":"first","generation":1,"ledgerId":response["ledgerId"]},"mutation":mutation});
    let acquire = mutate(json!({"op":"acquire_lease","reservation":{
        "id":"a","task":"t","owner":"w","resource":"r","slot":"s","kind":"worker","metadata":{},"pid":std::process::id()
    }}));
    let mut stream = daemon.connect(events(0));
    assert_eq!(read(&mut stream)["through"], 0);
    // Wait for independent proof of commit before dropping the unread reply.
    // Closing before accept can prevent the server from verifying peer credentials.
    let unread = daemon.connect(acquire.clone());
    let first = (0..5)
        .map(|_| read(&mut stream))
        .find(|event| event.get("seq").is_some())
        .expect("live acquire");
    drop(unread);
    assert_eq!(first["seq"], 1);
    assert_eq!(first["lease"]["state"], "active");
    assert!(first["lease"]["identity"]["startSec"]
        .as_u64()
        .is_some_and(|s| s > 0));
    drop(stream);
    assert_eq!(
        daemon.call(mutate(json!({"op":"renew_lease","id":"a","heartbeat":1})))["seq"],
        2
    );
    drop(daemon);
    let daemon = start();
    assert_eq!(daemon.call(claim), response);
    assert_eq!(daemon.call(acquire)["changed"], 0);
    let mut stream = daemon.connect(events(1));
    assert_eq!(read(&mut stream)["seq"], 2);
    assert_eq!(read(&mut stream)["through"], 2);
    assert_eq!(
        daemon.call(mutate(json!({"op":"reconcile_leases"})))["changed"],
        0
    );
    assert_eq!(
        daemon.call(mutate(json!({"op":"release_lease","id":"a"})))["seq"],
        3
    );
    let mut rows = daemon.connect(json!({"op":"list_leases"}));
    assert_eq!(read(&mut rows)["lease"]["state"], "released");
    assert_eq!(read(&mut rows)["seq"], 3);
    assert_eq!(
        daemon.call(json!({"op":"subscribe_events","after_seq":2}))["error"],
        "cursor_out_of_range"
    );
    assert_eq!(daemon.call(events(4))["error"], "cursor_out_of_range");
    assert_eq!(
        daemon.call(json!({"op":"claim_controller","controller":"second"}))["generation"],
        2
    );
    assert_eq!(
        daemon.call(mutate(json!({"op":"reconcile_leases"})))["error"],
        "stale_generation"
    );
}
