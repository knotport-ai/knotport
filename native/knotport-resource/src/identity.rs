//! Process observations never signal a process or infer death from a timeout.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Identity {
    pub pid: i32,
    pub start_sec: u64,
    pub start_usec: u64,
    pub pgid: i32,
}

impl Identity {
    pub fn valid(self) -> bool {
        self.pid > 0 && self.start_sec > 0 && self.start_usec < 1_000_000 && self.pgid > 1
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Observation<T> {
    Present(T),
    Absent,
    Denied,
    Unknown,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Liveness {
    Active,
    Departed,
    Ambiguous,
}

pub fn classify(
    expected: Identity,
    process: Observation<Identity>,
    group: Observation<()>,
) -> Liveness {
    use Observation::*;
    if !expected.valid() {
        return Liveness::Ambiguous;
    }
    match (process, group) {
        (Present(actual), Present(())) if actual == expected => Liveness::Active,
        // A surviving process group may still contain writers, even after its leader exits.
        (Absent, Absent) => Liveness::Departed,
        (Present(actual), Absent)
            if actual.valid()
                && actual.pid == expected.pid
                && (actual.start_sec, actual.start_usec)
                    != (expected.start_sec, expected.start_usec) =>
        {
            Liveness::Departed
        }
        _ => Liveness::Ambiguous,
    }
}

pub const BIRTH_VERIFICATION_SUPPORTED: bool = cfg!(target_os = "macos");

#[cfg(target_os = "macos")]
pub fn observe(pid: i32) -> Observation<Identity> {
    use std::mem::{size_of, MaybeUninit};
    if pid <= 0 {
        return Observation::Unknown;
    }
    let mut info = MaybeUninit::<libc::proc_bsdinfo>::uninit();
    let Ok(size) = i32::try_from(size_of::<libc::proc_bsdinfo>()) else {
        return Observation::Unknown;
    };
    // SAFETY: PROC_PIDTBSDINFO writes at most size bytes into matching storage.
    let read = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDTBSDINFO,
            0,
            info.as_mut_ptr().cast(),
            size,
        )
    };
    if read != size {
        if read > 0 {
            return Observation::Unknown;
        }
        match failed_probe() {
            Observation::Absent => (),
            other => return other,
        }
        // Confirm ESRCH independently before treating a failed read as absence.
        // SAFETY: signal zero checks existence only, and pid is positive.
        return if unsafe { libc::kill(pid, 0) } == -1 {
            failed_probe()
        } else {
            Observation::Unknown
        };
    }
    // SAFETY: the kernel returned the complete structure.
    let info = unsafe { info.assume_init() };
    let Ok(pgid) = i32::try_from(info.pbi_pgid) else {
        return Observation::Unknown;
    };
    let value = Identity {
        pid,
        start_sec: info.pbi_start_tvsec,
        start_usec: info.pbi_start_tvusec,
        pgid,
    };
    if i32::try_from(info.pbi_pid) == Ok(pid) && value.valid() {
        Observation::Present(value)
    } else {
        Observation::Unknown
    }
}

#[cfg(target_os = "macos")]
fn failed_probe<T>() -> Observation<T> {
    failure(std::io::Error::last_os_error().raw_os_error())
}

#[cfg(target_os = "macos")]
fn failure<T>(errno: Option<i32>) -> Observation<T> {
    match errno {
        Some(libc::ESRCH) => Observation::Absent,
        Some(libc::EPERM | libc::EACCES) => Observation::Denied,
        _ => Observation::Unknown,
    }
}

#[cfg(not(target_os = "macos"))]
pub fn observe(_: i32) -> Observation<Identity> {
    Observation::Unknown
}

pub fn verify(expected: Option<Identity>) -> Liveness {
    #[cfg(target_os = "macos")]
    if let Some(id) = expected.filter(|id| id.valid()) {
        let process = observe(id.pid);
        // SAFETY: pgid is greater than one and signal zero is a read-only group probe.
        let group = if unsafe { libc::kill(-id.pgid, 0) } == 0 {
            Observation::Present(())
        } else {
            failed_probe()
        };
        return classify(id, process, group);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = expected;
    Liveness::Ambiguous
}

#[cfg(test)]
mod tests {
    use super::*;
    use Observation::*;

    #[test]
    fn protects_uncertain_processes_and_live_groups() {
        let id = Identity {
            pid: 10,
            start_sec: 42,
            start_usec: 1,
            pgid: 10,
        };
        let reused = Identity {
            start_usec: 2,
            pgid: 20,
            ..id
        };
        assert_eq!(verify(None), Liveness::Ambiguous);
        assert_eq!(classify(id, Present(id), Present(())), Liveness::Active);
        assert_eq!(classify(id, Present(reused), Absent), Liveness::Departed);
        assert_eq!(classify(id, Absent, Absent), Liveness::Departed);
        for process in [Unknown, Denied, Absent, Present(reused)] {
            for group in [Unknown, Denied, Present(())] {
                assert_eq!(classify(id, process, group), Liveness::Ambiguous);
            }
        }
        assert_eq!(classify(id, Unknown, Absent), Liveness::Ambiguous);
        assert_eq!(
            classify(Identity { start_sec: 0, ..id }, Absent, Absent),
            Liveness::Ambiguous
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn only_esrch_confirms_absence() {
        assert_eq!(failure::<()>(Some(libc::ESRCH)), Absent);
        assert_eq!(failure::<()>(Some(libc::EPERM)), Denied);
        assert_eq!(failure::<()>(Some(libc::EIO)), Unknown);
        assert_eq!(failure::<()>(None), Unknown);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_current_birth_and_group() {
        let Present(id) = observe(i32::try_from(std::process::id()).expect("PID fits")) else {
            panic!("missing current process")
        };
        assert_eq!(verify(Some(id)), Liveness::Active);
    }
}
