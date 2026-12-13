//! Defense-in-depth parent-death monitoring for `knotport-guard proxy`.
//!
//! Isolates minimal OS syscall wrappers (kqueue `EVFILT_PROC` on macOS,
//! `prctl(PR_SET_PDEATHSIG)` on Linux, `OpenProcess`/`WaitForSingleObject` on Windows,
//! and stdin pipe-EOF detection) so the rest of the crate stays `#![forbid(unsafe_code)]`.
#![allow(unsafe_code)]

use std::io::{self, Read};
use std::thread;

use tokio::sync::watch;

/// Active parent-death watcher guard. Dropping it releases OS watcher handles cleanly.
pub struct ParentWatchGuard {
    #[cfg(target_os = "macos")]
    macos_kqueue: Option<MacosKqueueWake>,
    #[cfg(not(target_os = "macos"))]
    _phantom: (),
}

impl Drop for ParentWatchGuard {
    fn drop(&mut self) {
        #[cfg(target_os = "macos")]
        if let Some(wake) = self.macos_kqueue.take() {
            wake.signal_stop();
        }
    }
}

/// Arms Layer 1 (stdin pipe EOF watch when stdin is a pipe/socket) and Layer 2
/// (OS parent-PID death watch when `parent_pid` is provided).
///
/// Either trigger sends `true` on `shutdown_tx` so the proxy daemon exits cleanly.
pub fn arm_parent_watchers(
    parent_pid: Option<u32>,
    shutdown_tx: watch::Sender<bool>,
) -> ParentWatchGuard {
    if is_stdin_pipe() {
        spawn_stdin_eof_watcher(shutdown_tx.clone());
    }

    let valid_parent = parent_pid.filter(|&pid| pid > 1);
    #[cfg(target_os = "macos")]
    {
        let macos_kqueue = valid_parent.and_then(|pid| arm_macos_kqueue_watch(pid, shutdown_tx));
        ParentWatchGuard { macos_kqueue }
    }
    #[cfg(not(target_os = "macos"))]
    {
        if let Some(pid) = valid_parent {
            arm_non_macos_parent_watch(pid, shutdown_tx);
        }
        ParentWatchGuard { _phantom: () }
    }
}

/// Returns true iff standard input is a pipe or Unix socket (NOT a TTY, regular file, or `/dev/null`).
pub fn is_stdin_pipe() -> bool {
    #[cfg(unix)]
    {
        // SAFETY: An all-zero stat is valid storage for the fstat output on Unix.
        let mut st: libc::stat = unsafe { std::mem::zeroed() };
        // SAFETY: STDIN_FILENO is fd 0 and `st` is a valid aligned `libc::stat` buffer.
        let rc = unsafe { libc::fstat(libc::STDIN_FILENO, &mut st) };
        if rc != 0 {
            return false;
        }
        let file_type = st.st_mode & libc::S_IFMT;
        file_type == libc::S_IFIFO || file_type == libc::S_IFSOCK
    }
    #[cfg(windows)]
    {
        const STD_INPUT_HANDLE: u32 = (-10_i32) as u32;
        const FILE_TYPE_PIPE: u32 = 0x0003;
        #[link(name = "kernel32")]
        extern "system" {
            fn GetStdHandle(n_std_handle: u32) -> isize;
            fn GetFileType(h_file: isize) -> u32;
        }
        // SAFETY: Standard Win32 calls with constant handle selector.
        unsafe {
            let handle = GetStdHandle(STD_INPUT_HANDLE);
            handle != 0 && handle != -1 && GetFileType(handle) == FILE_TYPE_PIPE
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        false
    }
}

fn spawn_stdin_eof_watcher(shutdown_tx: watch::Sender<bool>) {
    let _ = thread::Builder::new()
        .name("knotport-guard-stdin-watch".into())
        .spawn(move || {
            let mut stdin = io::stdin();
            let mut buf = [0u8; 256];
            loop {
                match stdin.read(&mut buf) {
                    Ok(0) => {
                        let _ = shutdown_tx.send(true);
                        break;
                    }
                    Ok(_) => continue,
                    Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
                    Err(_) => {
                        let _ = shutdown_tx.send(true);
                        break;
                    }
                }
            }
        });
}

#[cfg(target_os = "macos")]
struct MacosKqueueWake {
    kq: libc::c_int,
    handle: Option<thread::JoinHandle<()>>,
}

#[cfg(target_os = "macos")]
impl MacosKqueueWake {
    const STOP_IDENT: usize = 1;

    fn signal_stop(mut self) {
        let trigger = libc::kevent {
            ident: Self::STOP_IDENT,
            filter: libc::EVFILT_USER,
            flags: 0,
            fflags: libc::NOTE_TRIGGER,
            data: 0,
            udata: std::ptr::null_mut(),
        };
        // SAFETY: `self.kq` remains open until after the watcher thread is joined below.
        unsafe {
            let _ = libc::kevent(
                self.kq,
                &trigger,
                1,
                std::ptr::null_mut(),
                0,
                std::ptr::null(),
            );
        }
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
        // SAFETY: The watcher thread has exited, so `self.kq` has no remaining users.
        unsafe {
            let _ = libc::close(self.kq);
        }
    }
}

#[cfg(target_os = "macos")]
fn arm_macos_kqueue_watch(
    parent_pid: u32,
    shutdown_tx: watch::Sender<bool>,
) -> Option<MacosKqueueWake> {
    // SAFETY: `kqueue()` allocates a fresh kernel event queue descriptor.
    let kq = unsafe { libc::kqueue() };
    if kq < 0 {
        // Fallback: check immediate reparenting if kqueue could not be created.
        if current_ppid() != parent_pid {
            let _ = shutdown_tx.send(true);
        }
        return None;
    }
    // SAFETY: `kq` is a valid fd; set FD_CLOEXEC so no grandchild inherits it.
    unsafe {
        let _ = libc::fcntl(kq, libc::F_SETFD, libc::FD_CLOEXEC);
    }

    let changes = [
        libc::kevent {
            ident: parent_pid as usize,
            filter: libc::EVFILT_PROC,
            flags: libc::EV_ADD | libc::EV_ENABLE | libc::EV_ONESHOT,
            fflags: libc::NOTE_EXIT,
            data: 0,
            udata: std::ptr::null_mut(),
        },
        libc::kevent {
            ident: MacosKqueueWake::STOP_IDENT,
            filter: libc::EVFILT_USER,
            flags: libc::EV_ADD | libc::EV_ENABLE | libc::EV_CLEAR,
            fflags: 0,
            data: 0,
            udata: std::ptr::null_mut(),
        },
    ];

    // SAFETY: `kq` is valid and `changes` points to 2 initialized `kevent` structs.
    let reg_rc = unsafe {
        libc::kevent(
            kq,
            changes.as_ptr(),
            changes.len() as libc::c_int,
            std::ptr::null_mut(),
            0,
            std::ptr::null(),
        )
    };
    if reg_rc < 0 {
        let err = io::Error::last_os_error();
        // SAFETY: `kq` is valid and not yet shared with any thread.
        unsafe {
            let _ = libc::close(kq);
        }
        if err.raw_os_error() == Some(libc::ESRCH) || current_ppid() != parent_pid {
            let _ = shutdown_tx.send(true);
        }
        return None;
    }

    // Eliminate the spawn-to-kevent race: if the parent died before registration,
    // macOS has already reparented us to PID 1 (`getppid() != parent_pid`).
    if current_ppid() != parent_pid {
        // SAFETY: `kq` is valid and not yet shared with any thread.
        unsafe {
            let _ = libc::close(kq);
        }
        let _ = shutdown_tx.send(true);
        return None;
    }

    let spawn_res = thread::Builder::new()
        .name("knotport-guard-parent-kqueue".into())
        .spawn(move || {
            // SAFETY: kevent contains integers and a nullable raw pointer, all valid when zero.
            let mut event: libc::kevent = unsafe { std::mem::zeroed() };
            loop {
                // SAFETY: `kq` stays open until `MacosKqueueWake::signal_stop` joins this thread.
                let n = unsafe {
                    libc::kevent(kq, std::ptr::null(), 0, &mut event, 1, std::ptr::null())
                };
                if n < 0 {
                    let err = io::Error::last_os_error();
                    if err.kind() == io::ErrorKind::Interrupted {
                        continue;
                    }
                    if current_ppid() != parent_pid {
                        let _ = shutdown_tx.send(true);
                    }
                    break;
                }
                if n == 0 {
                    continue;
                }
                if event.filter == libc::EVFILT_PROC {
                    let _ = shutdown_tx.send(true);
                    break;
                }
                if event.filter == libc::EVFILT_USER {
                    break;
                }
            }
        });

    match spawn_res {
        Ok(handle) => Some(MacosKqueueWake {
            kq,
            handle: Some(handle),
        }),
        Err(_) => {
            // SAFETY: Thread was not spawned, so close `kq` directly.
            unsafe {
                let _ = libc::close(kq);
            }
            None
        }
    }
}

#[cfg(unix)]
fn current_ppid() -> u32 {
    // SAFETY: `getppid` is always safe and cannot fail.
    unsafe { libc::getppid() as u32 }
}

#[cfg(target_os = "linux")]
fn arm_non_macos_parent_watch(parent_pid: u32, shutdown_tx: watch::Sender<bool>) {
    // SAFETY: `prctl(PR_SET_PDEATHSIG, SIGTERM)` asks the kernel to deliver SIGTERM
    // to this process when its parent dies.
    let rc = unsafe { libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM) };
    // Eliminate the spawn-to-prctl race: if parent already died, ppid has changed.
    if current_ppid() != parent_pid {
        let _ = shutdown_tx.send(true);
        return;
    }
    if rc != 0 {
        // Fallback if seccomp or container policy blocked prctl.
        spawn_unix_ppid_poll_watcher(parent_pid, shutdown_tx);
    }
}

#[cfg(all(unix, not(any(target_os = "macos", target_os = "linux"))))]
fn arm_non_macos_parent_watch(parent_pid: u32, shutdown_tx: watch::Sender<bool>) {
    if current_ppid() != parent_pid {
        let _ = shutdown_tx.send(true);
        return;
    }
    spawn_unix_ppid_poll_watcher(parent_pid, shutdown_tx);
}

#[cfg(all(unix, not(target_os = "macos")))]
fn spawn_unix_ppid_poll_watcher(parent_pid: u32, shutdown_tx: watch::Sender<bool>) {
    let _ = thread::Builder::new()
        .name("knotport-guard-ppid-poll".into())
        .spawn(move || {
            let rx = shutdown_tx.subscribe();
            loop {
                if *rx.borrow() {
                    break;
                }
                if current_ppid() != parent_pid {
                    let _ = shutdown_tx.send(true);
                    break;
                }
                thread::sleep(std::time::Duration::from_millis(200));
            }
        });
}

#[cfg(windows)]
fn arm_non_macos_parent_watch(parent_pid: u32, shutdown_tx: watch::Sender<bool>) {
    const SYNCHRONIZE: u32 = 0x0010_0000;
    const INFINITE: u32 = 0xFFFF_FFFF;

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> isize;
        fn WaitForSingleObject(h_handle: isize, dw_milliseconds: u32) -> u32;
        fn CloseHandle(h_object: isize) -> i32;
    }

    // SAFETY: Opening a synchronize-only handle to the parent PID.
    let handle = unsafe { OpenProcess(SYNCHRONIZE, 0, parent_pid) };
    if handle == 0 {
        // Parent already exited or cannot be opened.
        let _ = shutdown_tx.send(true);
        return;
    }
    let _ = thread::Builder::new()
        .name("knotport-guard-parent-win32".into())
        .spawn(move || {
            // SAFETY: `handle` is a valid Win32 process handle owned by this thread.
            unsafe {
                let _ = WaitForSingleObject(handle, INFINITE);
                let _ = CloseHandle(handle);
            }
            let _ = shutdown_tx.send(true);
        });
}

#[cfg(not(any(unix, windows)))]
fn arm_non_macos_parent_watch(_parent_pid: u32, _shutdown_tx: watch::Sender<bool>) {}
