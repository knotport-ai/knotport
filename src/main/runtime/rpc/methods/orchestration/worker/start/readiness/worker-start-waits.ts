type StartWait = {
  controller: AbortController
  lifetime: AbortSignal
  ended: Promise<boolean>
  purposes: Set<string>
}

const waits = new Map<string, StartWait>()

/** A handoff from admission to background readiness keeps the same database lifetime. */
export function registerWorkerStartWait(
  dispatchId: string,
  wait: (signal: AbortSignal) => Promise<void | 'disposed'>,
  lifetime: AbortSignal
): void {
  lifetime.throwIfAborted()
  cancelWorkerStartWait(dispatchId)
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, lifetime])
  // A terminal read can settle after retirement. Unlink the wait immediately, while
  // still observing its promise so a late rejection cannot escape.
  const forget = () => {
    if (waits.get(dispatchId)?.controller === controller) {
      waits.delete(dispatchId)
    }
  }
  const ended = wait(signal)
    .then(
      (outcome) => outcome !== 'disposed' && !lifetime.aborted,
      (error: unknown) => {
        if (!lifetime.aborted) {
          console.warn('[orchestration] worker start wait failed', dispatchId, error)
        }
        return false
      }
    )
    .finally(() => {
      lifetime.removeEventListener('abort', forget)
      forget()
    })
  if (!lifetime.aborted) {
    waits.set(dispatchId, { controller, lifetime, ended, purposes: new Set() })
    lifetime.addEventListener('abort', forget, { once: true })
  }
}

/** Starts between admission and a ready agent. Nothing resumes them after this process exits. */
export function workerStartsInFlight(): number {
  return waits.size
}

export function cancelWorkerStartWait(dispatchId: string): void {
  waits.get(dispatchId)?.controller.abort()
}

/** Deduplicate per generation. A retired wait cannot touch a closed or replacement database. */
export function afterWorkerStartWait(
  dispatchId: string,
  purpose: string,
  then: () => void | Promise<void>
): void {
  const current = waits.get(dispatchId)
  if (!current || current.purposes.has(purpose)) {
    return
  }
  current.purposes.add(purpose)
  void current.ended
    .then(async (completed) => {
      if (completed && !current.lifetime.aborted) {
        await then()
      }
    })
    .catch((error: unknown) => {
      console.warn('[orchestration] work after a worker start failed', dispatchId, purpose, error)
    })
}
