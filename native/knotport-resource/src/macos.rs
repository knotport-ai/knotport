use super::{Cpu, Disk, Host, Power, Pressure, ProbeError, ProcessTree, Source, Thermal};
use std::collections::HashSet;
use std::ffi::{CStr, CString};
use std::mem::size_of;
use std::os::unix::ffi::OsStrExt;
use std::path::Path;
use std::time::{Duration, Instant};

extern "C" {
    fn kp_host(ticks: *mut u32, pages: *mut u64) -> i32;
    fn kp_power(values: *mut i32) -> bool;
    fn kp_observe() -> bool;
    fn kp_wait(seconds: f64);
    fn kp_dirty() -> bool;
    fn kp_sleeping() -> bool;
}

// Activity Monitor counts app, wired and physically compressed memory.
// File-backed cache is outside internal pages. Purgeable pages are reclaimable.
fn memory_used_bytes(pages: [u64; 5], total: u64) -> u64 {
    let [internal, purgeable, wired, compressed, page_size] = pages;
    internal
        .saturating_sub(purgeable)
        .saturating_add(wired)
        .saturating_add(compressed)
        .saturating_mul(page_size)
        .min(total)
}

fn system(name: &'static str) -> ProbeError {
    ProbeError::System(name, std::io::Error::last_os_error())
}

// SAFETY: callers must pair each sysctl with its exact integer or C struct type.
unsafe fn sysctl<T>(key: &'static CStr) -> Result<T, ProbeError> {
    let mut value = std::mem::MaybeUninit::<T>::uninit();
    let mut len = size_of::<T>();
    // SAFETY: the output has len bytes and the write input is null.
    let rc = unsafe {
        libc::sysctlbyname(
            key.as_ptr(),
            value.as_mut_ptr().cast(),
            &mut len,
            std::ptr::null_mut(),
            0,
        )
    };
    if rc != 0 {
        return Err(system("sysctlbyname"));
    }
    if len != size_of::<T>() {
        return Err(ProbeError::Invalid("sysctlbyname"));
    }
    // SAFETY: the typed value was filled completely on success.
    Ok(unsafe { value.assume_init() })
}

pub fn disk(path: &Path) -> Result<Disk, ProbeError> {
    let name =
        CString::new(path.as_os_str().as_bytes()).map_err(|_| ProbeError::Invalid("workspace"))?;
    let mut info = std::mem::MaybeUninit::<libc::statvfs>::uninit();
    // SAFETY: the string is NUL-terminated and info points to writable storage.
    if unsafe { libc::statvfs(name.as_ptr(), info.as_mut_ptr()) } != 0 {
        return Err(system("statvfs"));
    }
    // SAFETY: statvfs initialized the structure.
    let info = unsafe { info.assume_init() };
    let unit = info.f_frsize as f64 / 1_073_741_824.;
    Ok(Disk {
        free: Some(info.f_bavail as f64 * unit),
        total: Some(info.f_blocks as f64 * unit),
    })
}

const TREE_LIMIT: usize = 4096;

// libproc has no cursor. Retry saturated buffers up to a hard bound, with a
// sentinel slot so an exact fit is distinguishable from a truncated result.
fn children(pid: i32, ids: &mut Vec<i32>) -> Result<usize, ProbeError> {
    loop {
        // SAFETY: the supplied byte count covers exactly the initialized PID slice.
        let count = unsafe {
            libc::proc_listchildpids(
                pid,
                ids.as_mut_ptr().cast(),
                std::mem::size_of_val(ids.as_slice()) as i32,
            )
        };
        let n = usize::try_from(count).map_err(|_| system("proc_listchildpids"))?;
        if n < ids.len() {
            return Ok(n);
        }
        if ids.len() > TREE_LIMIT {
            return Err(ProbeError::TreeLimit);
        }
        ids.resize((ids.len() * 2).min(TREE_LIMIT + 1), 0);
    }
}

pub fn process_tree(root: i32) -> Result<ProcessTree, ProbeError> {
    if root <= 0 {
        return Err(ProbeError::Invalid("pid"));
    }
    let mut stack = vec![root];
    let mut seen = HashSet::new();
    let mut ids = vec![0; 32];
    let mut result = ProcessTree::default();
    while let Some(pid) = stack.pop() {
        if !seen.insert(pid) {
            continue;
        }
        let mut task = std::mem::MaybeUninit::<libc::proc_taskinfo>::uninit();
        let len = size_of::<libc::proc_taskinfo>() as i32;
        // SAFETY: PROC_PIDTASKINFO writes at most len bytes into matching task storage.
        if unsafe {
            libc::proc_pidinfo(
                pid,
                libc::PROC_PIDTASKINFO,
                0,
                task.as_mut_ptr().cast(),
                len,
            )
        } != len
        {
            return Err(system("proc_pidinfo"));
        }
        // SAFETY: the full structure was returned.
        result.resident_bytes += unsafe { task.assume_init() }.pti_resident_size;
        result.count += 1;
        let n = children(pid, &mut ids)?;
        if result.count + stack.len() + n > TREE_LIMIT {
            return Err(ProbeError::TreeLimit);
        }
        stack.extend_from_slice(&ids[..n]);
    }
    Ok(result)
}

fn read_power() -> Result<Power, ProbeError> {
    let mut values = [-1; 5];
    // SAFETY: kp_power receives five writable int32_t slots.
    if !unsafe { kp_power(values.as_mut_ptr()) } {
        return Err(ProbeError::Invalid("IOKit"));
    }
    let [source, charge, minutes, low, thermal] = values;
    Ok(Power {
        source: match source {
            1 => Source::Ac,
            0 => Source::Battery,
            _ => Source::Unknown,
        },
        charge_pct: (0..=10000)
            .contains(&charge)
            .then_some(charge as f64 / 100.),
        remaining_minutes: minutes.try_into().ok(),
        low_power_mode: match low {
            0 => Some(false),
            1 => Some(true),
            _ => None,
        },
        thermal: match thermal {
            0 => Thermal::Nominal,
            1 => Thermal::Fair,
            2 => Thermal::Serious,
            3 => Thermal::Critical,
            _ => Thermal::Unknown,
        },
    })
}

/// The main run loop owns the notification sources. Keep the monitor on that thread.
pub struct Monitor {
    cpu: Cpu,
    power: Option<(Instant, Power)>,
    main_thread: std::marker::PhantomData<*mut ()>,
}

impl Monitor {
    pub fn start() -> Result<Self, ProbeError> {
        // SAFETY: registration checks the caller's thread and retains no Rust data.
        if !unsafe { kp_observe() } {
            return Err(ProbeError::Invalid("main thread"));
        }
        Ok(Self {
            cpu: Cpu::default(),
            power: None,
            main_thread: std::marker::PhantomData,
        })
    }

    pub fn reset(&mut self) {
        self.power = None;
        self.cpu = Cpu::default();
    }

    pub fn wait(&mut self, duration: Duration) {
        // SAFETY: only the original main thread can drive this run loop.
        unsafe { kp_wait(duration.as_secs_f64()) }
        // SAFETY: atomic notification flag holds no references.
        if unsafe { kp_dirty() } {
            self.power = None;
        }
    }

    pub fn sleeping(&self) -> bool {
        // SAFETY: reads an atomic flag in the notification shim.
        unsafe { kp_sleeping() }
    }

    pub fn sample(&mut self) -> Result<(Host, Power), ProbeError> {
        let mut ticks = [0; 4];
        let mut pages = [0; 5];
        // SAFETY: both outputs match the SDK shim's array length and integer widths.
        if unsafe { kp_host(ticks.as_mut_ptr(), pages.as_mut_ptr()) } != 0 {
            return Err(ProbeError::Invalid("Mach host statistics"));
        }
        let cpu = self.cpu.update(ticks, Instant::now());
        // SAFETY: macOS exports hw.memsize as a uint64_t.
        let total = unsafe { sysctl::<u64>(c"hw.memsize") }?;
        // SAFETY: vm.swapusage is an xsw_usage.
        let swap = unsafe { sysctl::<libc::xsw_usage>(c"vm.swapusage") }?;
        // SAFETY: the kernel pressure level is an integer when available.
        let pressure = match unsafe { sysctl::<i32>(c"kern.memorystatus_vm_pressure_level") } {
            Ok(1) => Pressure::Normal,
            Ok(2) => Pressure::Warning,
            Ok(4) => Pressure::Critical,
            _ => Pressure::Unknown,
        };
        if self
            .power
            .as_ref()
            .is_none_or(|(t, _)| t.elapsed() >= Duration::from_secs(5))
        {
            self.power = Some((Instant::now(), read_power()?));
        }
        let power = self
            .power
            .as_ref()
            .ok_or(ProbeError::Invalid("power"))?
            .1
            .clone();
        Ok((
            Host {
                cpu_busy_pct: cpu.map(|(busy, _)| busy),
                foreground_headroom_pct: cpu.map(|(_, headroom)| headroom),
                ram_used: Some(memory_used_bytes(pages, total) as f64 / 1048576.),
                ram_total: Some(total as f64 / 1048576.),
                swap_used: Some(swap.xsu_used as f64 / 1048576.),
                memory_pressure: pressure,
                disk: Disk::default(),
            },
            power,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_used_excludes_cache_and_bounds_inconsistent_samples() {
        let total = 100 * 16384;
        assert_eq!(memory_used_bytes([50, 10, 12, 8, 16384], total), 60 * 16384);
        assert_eq!(memory_used_bytes([1, 3, 2, 4, 4096], total), 6 * 4096);
        assert_eq!(memory_used_bytes([95, 0, 7, 2, 16384], total), total);
        assert_eq!(memory_used_bytes([u64::MAX, 0, 1, 1, 4096], total), total);
    }

    #[test]
    fn a_saturated_pid_buffer_grows_until_complete_or_fails() {
        let mut slots = vec![0; 1];
        // PID 1 has multiple children on macOS. Only enumerate IDs, never inspect other users' tasks.
        let n = children(1, &mut slots).expect("list child identifiers");
        assert!(n > 0 && n < slots.len());
    }
}
