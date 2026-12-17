//! Observation only. No process control, scheduling or admission decisions.
pub mod identity;
use serde::Serialize;
#[cfg(any(test, not(target_os = "macos")))]
use std::path::Path;
use thiserror::Error;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub use macos::{disk, process_tree, Monitor};

#[derive(Debug, Error)]
pub enum ProbeError {
    #[error("unsupported platform")]
    Unsupported,
    #[error("{0} returned an invalid reading")]
    Invalid(&'static str),
    #[error("process tree exceeded the observation limit")]
    TreeLimit,
    #[error("{0}: {1}")]
    System(&'static str, #[source] std::io::Error),
}

#[derive(Clone, Copy, Debug, Default, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Pressure {
    Normal,
    Warning,
    Critical,
    #[default]
    Unknown,
}

#[derive(Clone, Copy, Debug, Default, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Ac,
    Battery,
    #[default]
    Unknown,
}

#[derive(Clone, Copy, Debug, Default, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Thermal {
    Nominal,
    Fair,
    Serious,
    Critical,
    #[default]
    Unknown,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Power {
    pub source: Source,
    pub charge_pct: Option<f64>,
    pub remaining_minutes: Option<u32>,
    pub low_power_mode: Option<bool>,
    pub thermal: Thermal,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Disk {
    #[serde(rename = "diskFreeGiB")]
    pub free: Option<f64>,
    #[serde(rename = "diskTotalGiB")]
    pub total: Option<f64>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Host {
    pub cpu_busy_pct: Option<f64>,
    pub foreground_headroom_pct: Option<f64>,
    #[serde(rename = "ramUsedMiB")]
    pub ram_used: Option<f64>,
    #[serde(rename = "ramTotalMiB")]
    pub ram_total: Option<f64>,
    #[serde(rename = "swapUsedMiB")]
    pub swap_used: Option<f64>,
    pub memory_pressure: Pressure,
    #[serde(flatten)]
    pub disk: Disk,
}

#[derive(Debug, Default)]
pub struct ProcessTree {
    pub count: usize,
    pub resident_bytes: u64,
}

#[cfg(not(target_os = "macos"))]
pub struct Monitor;
#[cfg(not(target_os = "macos"))]
impl Monitor {
    pub fn start() -> Result<Self, ProbeError> {
        Err(ProbeError::Unsupported)
    }
}
#[cfg(not(target_os = "macos"))]
pub fn process_tree(_: i32) -> Result<ProcessTree, ProbeError> {
    Err(ProbeError::Unsupported)
}
#[cfg(not(target_os = "macos"))]
pub fn disk(_: &Path) -> Result<Disk, ProbeError> {
    Err(ProbeError::Unsupported)
}

#[cfg(any(test, target_os = "macos"))]
#[derive(Default)]
struct Cpu {
    previous: Option<([u32; 4], std::time::Instant)>,
    headroom: Option<f64>,
}

#[cfg(any(test, target_os = "macos"))]
impl Cpu {
    fn update(&mut self, ticks: [u32; 4], now: std::time::Instant) -> Option<(f64, f64)> {
        let (previous, then) = self.previous.replace((ticks, now))?;
        let delta: [u64; 4] = std::array::from_fn(|i| ticks[i].wrapping_sub(previous[i]).into());
        let total: u64 = delta.iter().sum();
        if total == 0 {
            return None;
        }
        let idle = 100.0 * delta[2] as f64 / total as f64;
        let weight = (-now.duration_since(then).as_secs_f64() / 5.0).exp();
        let headroom = idle + weight * (self.headroom.unwrap_or(idle) - idle);
        self.headroom = Some(headroom);
        Some((100.0 - idle, headroom))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn cpu_requires_deltas_and_uses_elapsed_time() {
        let mut cpu = Cpu::default();
        let t = Instant::now();
        assert_eq!(cpu.update([u32::MAX, 0, 0, 0], t), None);
        assert_eq!(
            cpu.update([0; 4], t + Duration::from_secs(1)),
            Some((100., 0.))
        );
        let (busy, headroom) = cpu
            .update([0, 0, 5, 0], t + Duration::from_secs(6))
            .expect("idle delta");
        assert_eq!(busy, 0.);
        assert!((headroom - 63.212).abs() < 0.001);
        assert_eq!(cpu.update([0, 0, 5, 0], t + Duration::from_secs(7)), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn live_observations() {
        let own = process_tree(std::process::id() as i32).expect("own tree");
        assert!(own.count >= 1 && own.resident_bytes > 0);
        assert!(disk(Path::new(".")).expect("workspace").total > Some(0.));
    }
}
