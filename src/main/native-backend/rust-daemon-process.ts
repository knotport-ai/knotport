import type { ChildProcessWithoutNullStreams } from 'node:child_process'

const GRACEFUL_CLOSE_WAIT_MS = 500
const SIGTERM_WAIT_MS = 1_000
const SIGKILL_WAIT_MS = 250

function waitForExitOrTimeout(exited: Promise<void>, timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        resolve(false)
      }
    }, timeoutMs)
    timer.unref?.()
    void exited.then(() => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        resolve(true)
      }
    })
  })
}

/**
 * Stops `knotportd-rs` cleanly: closes stdin first so the daemon flushes WAL/watchers,
 * then escalates to SIGTERM and bounded SIGKILL so zero orphan processes remain.
 */
export async function stopRustDaemonProcess(proc: ChildProcessWithoutNullStreams): Promise<void> {
  if (proc.exitCode !== null || proc.signalCode !== null) {
    return
  }
  const exited = new Promise<void>((resolve) => {
    proc.once('exit', () => resolve())
  })
  try {
    proc.stdin.end()
  } catch {
    // Ignore already-closed stdin.
  }

  if (await waitForExitOrTimeout(exited, GRACEFUL_CLOSE_WAIT_MS)) {
    return
  }
  try {
    proc.kill('SIGTERM')
  } catch {
    return
  }
  if (await waitForExitOrTimeout(exited, SIGTERM_WAIT_MS)) {
    return
  }
  try {
    proc.kill('SIGKILL')
  } catch {
    // Already exited.
  }
  await waitForExitOrTimeout(exited, SIGKILL_WAIT_MS)
}
