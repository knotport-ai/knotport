import type { ScanInput } from './contract'

const retryDelays = [30_000, 120_000]
type Failure = { fingerprint: string; attempts: number; timer?: ReturnType<typeof setTimeout> }

// A bad response has a finite budget for this version of each task. Neither a view
// refresh nor a provider usage event should bypass the wait or refill that budget.
export class ScanRetries {
  private readonly failures = new Map<string, Failure>()

  forget(key: string) {
    clearTimeout(this.failures.get(key)?.timer)
    this.failures.delete(key)
  }

  blocked({ key, fingerprint }: ScanInput) {
    const failure = this.failures.get(key)
    if (!failure) {
      return false
    }
    if (failure.fingerprint !== fingerprint) {
      this.forget(key)
      return false
    }
    return failure.timer !== undefined || failure.attempts > retryDelays.length
  }

  failed(input: ScanInput, retry: () => void) {
    const { key, fingerprint } = input
    const attempts = (this.failures.get(key)?.attempts ?? 0) + 1
    const failure: Failure = { fingerprint, attempts }
    this.failures.set(key, failure)
    const delay = retryDelays[attempts - 1]
    if (delay === undefined) {
      return
    }
    failure.timer = setTimeout(() => {
      failure.timer = undefined
      retry()
    }, delay)
    failure.timer.unref()
  }

  dispose() {
    for (const failure of this.failures.values()) {
      clearTimeout(failure.timer)
    }
    this.failures.clear()
  }
}
