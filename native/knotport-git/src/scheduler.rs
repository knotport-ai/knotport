use crate::types::GitError;
use std::collections::{HashMap, VecDeque};
use std::future::Future;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::oneshot;

/// Request priority distinguishing UI-facing interactive probes from periodic background scans.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Priority {
    Interactive,
    Background,
}

#[derive(Debug, Clone)]
pub struct SchedulerConfig {
    pub max_concurrency: usize,
    /// Number of consecutive Interactive grants allowed before yielding 1 slot to a waiting
    /// Background task, preventing low-priority starvation under sustained Interactive traffic.
    pub interactive_burst_limit: usize,
    /// Duration after which a running repo operation marks that repo as stalled.
    pub stall_threshold: Duration,
    /// Quarantine window during which background scans for a stalled repo fast-fail.
    pub quarantine_duration: Duration,
}

impl Default for SchedulerConfig {
    fn default() -> Self {
        let cores = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4);
        Self {
            max_concurrency: cores.clamp(4, 32),
            interactive_burst_limit: 4,
            stall_threshold: Duration::from_secs(5),
            quarantine_duration: Duration::from_secs(5),
        }
    }
}

struct SemaphoreInner {
    available: usize,
    interactive_streak: usize,
    interactive_waiters: VecDeque<oneshot::Sender<()>>,
    background_waiters: VecDeque<oneshot::Sender<()>>,
}

/// Fair priority semaphore: serves Interactive ahead of Background while guaranteeing at least 1
/// Background grant every `interactive_burst_limit` Interactive grants when Background tasks wait.
#[derive(Clone)]
pub struct PrioritySemaphore {
    inner: Arc<Mutex<SemaphoreInner>>,
    interactive_burst_limit: usize,
}

pub struct PriorityPermit {
    semaphore: PrioritySemaphore,
}

impl Drop for PriorityPermit {
    fn drop(&mut self) {
        self.semaphore.release_one();
    }
}

impl PrioritySemaphore {
    pub fn new(permits: usize, interactive_burst_limit: usize) -> Self {
        Self {
            inner: Arc::new(Mutex::new(SemaphoreInner {
                available: permits.max(1),
                interactive_streak: 0,
                interactive_waiters: VecDeque::new(),
                background_waiters: VecDeque::new(),
            })),
            interactive_burst_limit: interactive_burst_limit.max(1),
        }
    }

    pub async fn acquire(&self, priority: Priority) -> PriorityPermit {
        let rx = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if guard.available > 0 {
                guard.available -= 1;
                match priority {
                    Priority::Interactive => {
                        guard.interactive_streak = guard.interactive_streak.saturating_add(1);
                    }
                    Priority::Background => {
                        guard.interactive_streak = 0;
                    }
                }
                return PriorityPermit {
                    semaphore: self.clone(),
                };
            }
            let (tx, rx) = oneshot::channel();
            match priority {
                Priority::Interactive => guard.interactive_waiters.push_back(tx),
                Priority::Background => guard.background_waiters.push_back(tx),
            }
            rx
        };

        struct WaiterGuard<'a> {
            semaphore: &'a PrioritySemaphore,
            rx: oneshot::Receiver<()>,
            acquired: bool,
        }

        impl Drop for WaiterGuard<'_> {
            fn drop(&mut self) {
                if !self.acquired {
                    // Close before checking try_recv so a concurrent release_one either sees a
                    // closed receiver and skips us, or already sent the permit which we return.
                    self.rx.close();
                    if self.rx.try_recv().is_ok() {
                        self.semaphore.release_one();
                    }
                }
            }
        }

        let mut waiter = WaiterGuard {
            semaphore: self,
            rx,
            acquired: false,
        };
        let _ = (&mut waiter.rx).await;
        waiter.acquired = true;
        PriorityPermit {
            semaphore: self.clone(),
        }
    }

    fn release_one(&self) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            let pick_background = !guard.background_waiters.is_empty()
                && (guard.interactive_waiters.is_empty()
                    || guard.interactive_streak >= self.interactive_burst_limit);
            let waiter = if pick_background {
                guard.interactive_streak = 0;
                guard.background_waiters.pop_front()
            } else if let Some(w) = guard.interactive_waiters.pop_front() {
                guard.interactive_streak = guard.interactive_streak.saturating_add(1);
                Some(w)
            } else {
                guard.interactive_streak = 0;
                guard.background_waiters.pop_front()
            };

            match waiter {
                Some(tx) => {
                    if tx.send(()).is_ok() {
                        return;
                    }
                    // Waiter was cancelled before receiving the permit; try the next one.
                }
                None => {
                    guard.available += 1;
                    return;
                }
            }
        }
    }
}

const MAX_QUARANTINE_ENTRIES: usize = 256;

/// Priority scheduler with anti-starvation and per-repo 5s stall quarantine.
#[derive(Clone)]
pub struct GitScheduler {
    semaphore: PrioritySemaphore,
    quarantine: Arc<Mutex<HashMap<String, Instant>>>,
    config: SchedulerConfig,
}

impl GitScheduler {
    pub fn new(config: SchedulerConfig) -> Self {
        let semaphore =
            PrioritySemaphore::new(config.max_concurrency, config.interactive_burst_limit);
        Self {
            semaphore,
            quarantine: Arc::new(Mutex::new(HashMap::new())),
            config,
        }
    }

    pub fn max_concurrency(&self) -> usize {
        self.config.max_concurrency
    }

    pub fn is_quarantined(&self, repo_key: &str) -> Option<Duration> {
        let mut guard = self.quarantine.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        if let Some(&until) = guard.get(repo_key) {
            if until > now {
                return Some(until.duration_since(now));
            }
            guard.remove(repo_key);
        }
        None
    }

    pub fn mark_stalled(&self, repo_key: &str) {
        let mut guard = self.quarantine.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        if guard.len() >= 64 {
            guard.retain(|_, until| *until > now);
        }
        if guard.len() >= MAX_QUARANTINE_ENTRIES && !guard.contains_key(repo_key) {
            if let Some(oldest_key) = guard
                .iter()
                .min_by_key(|(_, until)| **until)
                .map(|(k, _)| k.clone())
            {
                guard.remove(&oldest_key);
            }
        }
        guard.insert(repo_key.to_string(), now + self.config.quarantine_duration);
    }

    pub fn quarantine_len(&self) -> usize {
        self.quarantine
            .lock()
            .map(|guard| guard.len())
            .unwrap_or(0)
    }

    pub fn clear_quarantine(&self, repo_key: &str) {
        let mut guard = self.quarantine.lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(repo_key);
    }

    /// Executes a blocking Git task under priority scheduling and per-repo stall quarantine.
    /// Background requests to a quarantined repo fail fast without consuming a permit.
    pub async fn run_blocking<F, T>(
        &self,
        repo_key: &str,
        priority: Priority,
        task: F,
    ) -> Result<T, GitError>
    where
        F: FnOnce() -> Result<T, GitError> + Send + 'static,
        T: Send + 'static,
    {
        if priority == Priority::Background {
            if let Some(remaining) = self.is_quarantined(repo_key) {
                return Err(GitError::Quarantined {
                    repo: repo_key.to_string(),
                    remaining_ms: remaining.as_millis() as u64,
                });
            }
        }

        let _permit = self.semaphore.acquire(priority).await;
        let started = Instant::now();
        let res = tokio::task::spawn_blocking(task)
            .await
            .map_err(|err| GitError::Other(format!("blocking task panicked: {err}")))?;
        if started.elapsed() >= self.config.stall_threshold {
            self.mark_stalled(repo_key);
        }
        res
    }

    /// Executes an async Git task under priority scheduling and per-repo stall quarantine.
    pub async fn run_async<F, Fut, T>(
        &self,
        repo_key: &str,
        priority: Priority,
        f: F,
    ) -> Result<T, GitError>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<T, GitError>>,
    {
        if priority == Priority::Background {
            if let Some(remaining) = self.is_quarantined(repo_key) {
                return Err(GitError::Quarantined {
                    repo: repo_key.to_string(),
                    remaining_ms: remaining.as_millis() as u64,
                });
            }
        }

        let _permit = self.semaphore.acquire(priority).await;
        let started = Instant::now();
        let res = f().await;
        if started.elapsed() >= self.config.stall_threshold {
            self.mark_stalled(repo_key);
        }
        res
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[tokio::test]
    async fn priority_scheduler_prevents_background_starvation() {
        let scheduler = GitScheduler::new(SchedulerConfig {
            max_concurrency: 1,
            interactive_burst_limit: 2,
            stall_threshold: Duration::from_secs(5),
            quarantine_duration: Duration::from_secs(5),
        });

        // Hold the sole permit so waiters queue up cleanly.
        let gate = scheduler.semaphore.acquire(Priority::Interactive).await;
        let order = Arc::new(Mutex::new(Vec::<&'static str>::new()));

        let mut handles = Vec::new();
        // Enqueue 4 interactive and 2 background tasks while permit is held.
        for _ in 0..4 {
            let s = scheduler.clone();
            let o = order.clone();
            handles.push(tokio::spawn(async move {
                let _p = s.semaphore.acquire(Priority::Interactive).await;
                o.lock().unwrap().push("I");
            }));
        }
        for _ in 0..2 {
            let s = scheduler.clone();
            let o = order.clone();
            handles.push(tokio::spawn(async move {
                let _p = s.semaphore.acquire(Priority::Background).await;
                o.lock().unwrap().push("B");
            }));
        }

        tokio::time::sleep(Duration::from_millis(30)).await;
        drop(gate);
        for h in handles {
            h.await.unwrap();
        }

        let seq = order.lock().unwrap().clone();
        assert_eq!(seq.len(), 6);
        let first_bg = seq.iter().position(|&k| k == "B").unwrap();
        // Background must not be pushed all the way behind all 4 Interactive tasks.
        assert!(
            first_bg <= 2,
            "background starved behind interactive tasks: {seq:?}"
        );
    }

    #[tokio::test]
    async fn per_repo_stall_quarantine_isolates_slow_repo() {
        let scheduler = GitScheduler::new(SchedulerConfig {
            max_concurrency: 4,
            interactive_burst_limit: 4,
            stall_threshold: Duration::from_millis(25),
            quarantine_duration: Duration::from_millis(250),
        });

        let ran = Arc::new(AtomicUsize::new(0));
        let r = ran.clone();
        scheduler
            .run_blocking("repo-slow", Priority::Background, move || {
                std::thread::sleep(Duration::from_millis(35));
                r.fetch_add(1, Ordering::SeqCst);
                Ok(())
            })
            .await
            .unwrap();

        assert!(scheduler.is_quarantined("repo-slow").is_some());
        assert!(scheduler.is_quarantined("repo-fast").is_none());

        // Background request to slow repo is quarantined immediately.
        let err = scheduler
            .run_blocking("repo-slow", Priority::Background, || Ok(()))
            .await
            .unwrap_err();
        assert!(matches!(err, GitError::Quarantined { .. }));

        // Other repos continue unaffected.
        scheduler
            .run_blocking("repo-fast", Priority::Background, || Ok(42))
            .await
            .unwrap();

        // Interactive request still succeeds even on quarantined repo.
        let val = scheduler
            .run_blocking("repo-slow", Priority::Interactive, || Ok(7))
            .await
            .unwrap();
        assert_eq!(val, 7);

        // Quarantine clears after duration elapses.
        tokio::time::sleep(Duration::from_millis(260)).await;
        assert!(scheduler.is_quarantined("repo-slow").is_none());
    }

    #[tokio::test]
    async fn cancelled_waiter_after_permit_grant_returns_permit_without_deadlock() {
        let sem = PrioritySemaphore::new(1, 4);
        let held = sem.acquire(Priority::Interactive).await;

        let sem_a = sem.clone();
        let fut_a = Box::pin(async move {
            let _p = sem_a.acquire(Priority::Interactive).await;
        });
        let sem_b = sem.clone();
        let fut_b = Box::pin(async move { sem_b.acquire(Priority::Interactive).await });

        // Poll fut_a once manually so it registers its oneshot waiter in the semaphore queue.
        let waker = std::task::Waker::noop();
        let mut cx = std::task::Context::from_waker(waker);
        let mut fut_a = fut_a;
        assert!(fut_a.as_mut().poll(&mut cx).is_pending());

        // Dropping `held` delivers the permit into fut_a's oneshot channel immediately.
        drop(held);
        // Cancel fut_a BEFORE polling it again: without the WaiterGuard Drop fix this leaks the
        // sole permit forever and deadlocks fut_b.
        drop(fut_a);

        let permit_b = tokio::time::timeout(Duration::from_millis(500), fut_b)
            .await
            .expect("permit must not leak when a granted waiter is dropped before poll");
        drop(permit_b);
    }

    #[test]
    fn quarantine_map_prunes_expired_and_stays_bounded() {
        let scheduler = GitScheduler::new(SchedulerConfig {
            max_concurrency: 2,
            interactive_burst_limit: 4,
            stall_threshold: Duration::from_secs(5),
            quarantine_duration: Duration::from_secs(60),
        });
        for i in 0..400 {
            scheduler.mark_stalled(&format!("repo-{i}"));
        }
        assert!(
            scheduler.quarantine_len() <= MAX_QUARANTINE_ENTRIES,
            "quarantine map exceeded cap: {}",
            scheduler.quarantine_len()
        );
    }
}
