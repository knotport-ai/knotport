// Tells the account service one number: how much on this computer waits for its owner. The service adds it to
// the unread messages it counts itself, so the phone's icon says what the chat lists say.

import { settleWithinMs } from '../../startup/quit/quit-teardown-deadline'

/** The service forgets a number after three of these, and with it what this computer adds. */
export const HOST_BADGE_REPEAT_MS = 60_000
/** Changes close together make one report. */
export const HOST_BADGE_WAKE_MS = 2_000
/** An older service has no such route; ask again now and then in case it is updated. */
export const HOST_BADGE_UNSUPPORTED_MS = 30 * 60_000

/** Quitting and signing out wait this long at most; the service forgets the number by itself anyway. */
const HOST_BADGE_WITHDRAW_MS = 1_500

export type HostBadgeOutcome = 'sent' | 'unsupported'

export type HostBadgeDeps = {
  /** The account signed in on this computer, whose phones show the number. */
  account: () => string | null
  /** Null while it can't be counted; a guess would be worse than the last number. */
  count: () => Promise<number | null>
  send: (count: number) => Promise<HostBadgeOutcome>
  /** For the account that was told, which may already be signing out here. */
  withdraw: (account: string) => Promise<void>
  now?: () => number
}

export class HostBadgeReporter {
  private timer: ReturnType<typeof setTimeout> | undefined
  private dueAt = Number.POSITIVE_INFINITY
  private running: Promise<void> | null = null
  private wokenWhileRunning = false
  private stopped = false
  private last: { account: string; count: number; at: number } | null = null
  private unsupportedUntil = 0

  constructor(private readonly deps: HostBadgeDeps) {}

  /** Something the number is made of may have changed. */
  wake(): void {
    if (this.running) {
      this.wokenWhileRunning = true
    } else {
      this.schedule(HOST_BADGE_WAKE_MS)
    }
  }

  /** Takes the number back, after any report still on its way so that one can't land last. */
  async withdraw(): Promise<void> {
    await this.running
    const { last } = this
    if (!last) {
      return
    }
    this.last = null
    await this.deps.withdraw(last.account).catch(() => {})
  }

  stop(): Promise<void> {
    this.stopped = true
    clearTimeout(this.timer)
    return this.withdraw()
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private schedule(delay: number): void {
    const at = this.now() + delay
    if (this.stopped || at >= this.dueAt) {
      return
    }
    clearTimeout(this.timer)
    this.dueAt = at
    this.timer = setTimeout(() => {
      this.dueAt = Number.POSITIVE_INFINITY
      this.running = this.run()
    }, delay)
    this.timer.unref?.()
  }

  private async run(): Promise<void> {
    this.wokenWhileRunning = false
    try {
      await this.report()
    } catch {
      // Offline or refused: the next repeat tries again.
    } finally {
      this.running = null
      this.schedule(this.wokenWhileRunning ? HOST_BADGE_WAKE_MS : HOST_BADGE_REPEAT_MS)
    }
  }

  private async report(): Promise<void> {
    const account = this.deps.account()
    if (!account || this.now() < this.unsupportedUntil) {
      return
    }
    const count = await this.deps.count()
    if (count === null || this.stopped || this.deps.account() !== account) {
      return
    }
    const { last } = this
    // A zero is said too: it is what tells the service this computer has nothing waiting.
    if (
      last?.account === account &&
      last.count === count &&
      this.now() - last.at < HOST_BADGE_REPEAT_MS - HOST_BADGE_WAKE_MS
    ) {
      return
    }
    if ((await this.deps.send(count)) === 'unsupported') {
      this.unsupportedUntil = this.now() + HOST_BADGE_UNSUPPORTED_MS
      return
    }
    this.last = { account, count, at: this.now() }
  }
}

const reporters = new Map<object, HostBadgeReporter>()

/** One per host; `runtime` is only its identity. */
export function setHostBadgeReporter(runtime: object, reporter: HostBadgeReporter): void {
  void reporters.get(runtime)?.stop()
  reporters.set(runtime, reporter)
  reporter.wake()
}

export function wakeHostBadge(runtime: object): void {
  reporters.get(runtime)?.wake()
}

export function stopHostBadge(runtime: object): void {
  void reporters.get(runtime)?.stop()
  reporters.delete(runtime)
}

/** The account is signing out: its phones stop adding this computer's number now, not when it lapses. */
export async function withdrawHostBadges(): Promise<void> {
  await settleWithinMs(
    Promise.all([...reporters.values()].map((reporter) => reporter.withdraw())),
    HOST_BADGE_WITHDRAW_MS
  )
}

/** The host is quitting. */
export async function closeHostBadges(): Promise<void> {
  const closing = [...reporters.values()].map((reporter) => reporter.stop())
  reporters.clear()
  await settleWithinMs(Promise.all(closing), HOST_BADGE_WITHDRAW_MS)
}
