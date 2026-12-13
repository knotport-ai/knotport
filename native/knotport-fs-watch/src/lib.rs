mod canary;
mod filter;
#[cfg(target_os = "linux")]
mod linux_inotify;
#[cfg(any(target_os = "macos", test))]
mod macos_path_cache;
#[cfg(target_os = "macos")]
mod macos_shallow_kqueue;
pub mod protocol;
pub mod watcher;
#[cfg(target_os = "windows")]
mod windows_watcher;

pub use protocol::{
    DeliveryHealthState, HostToWatcherMessage, WatcherDeliveryOptions, WatcherEvent,
    WatcherSubscribeOptions, WatcherToHostMessage,
};
pub use watcher::{run_watch_loop, WatchEngine};

#[cfg(test)]
mod in_process_tests {
    use super::*;
    use std::fs;
    use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

    #[test]
    fn in_process_watch_engine_delivers_file_events_over_mpsc() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "knotport-fs-watch-mpsc-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).expect("create temp dir");

        let (engine, rx) = WatchEngine::start().expect("start watch engine");
        engine
            .subscribe(
                1,
                &dir,
                WatcherSubscribeOptions::default(),
                WatcherDeliveryOptions::default(),
            )
            .expect("subscribe");

        let deadline = Instant::now() + Duration::from_secs(10);
        let mut subscribed = false;
        while Instant::now() < deadline {
            if let Ok(msg) = rx.recv_timeout(Duration::from_millis(200)) {
                if matches!(msg, WatcherToHostMessage::Subscribed { id: 1 }) {
                    subscribed = true;
                    break;
                }
            }
        }
        assert!(subscribed, "expected Subscribed confirmation over MPSC");

        let probe = dir.join("hello.txt");
        fs::write(&probe, b"v1").expect("write probe file");

        let mut saw_event = false;
        let event_deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < event_deadline {
            if let Ok(WatcherToHostMessage::Events { id: 1, events }) =
                rx.recv_timeout(Duration::from_millis(200))
            {
                if events.iter().any(|ev| ev.path.ends_with("hello.txt")) {
                    saw_event = true;
                    break;
                }
            }
        }
        assert!(saw_event, "expected file change event over MPSC channel");

        engine.unsubscribe(1).expect("unsubscribe");
        engine.shutdown();
        let _ = fs::remove_dir_all(&dir);
    }
}
