// Waits until a negotiation changes, for a caller that would otherwise ask again and again. What it
// answers is always the server's own current state: being told of a change only says when to look.
import { waitForPromiseWithSignal } from '../../shared/concurrency/abort-signal-reason'
import type { NegotiationWaitOutcome } from '../../shared/network/negotiation-wait'
import {
  SETTLED_NEGOTIATION_STATES,
  type TypedNegotiation
} from '../../shared/network/network-grant-wire'
import { UcpCloudRequestError } from './ucp-cloud-client'
import { UcpNotSignedInError } from './ucp-service'

/** Between looks while changes are told, in case one was not. */
const TOLD_RECHECK_MS = 60_000
/** Between looks while they are not, as on a server that offers no events. */
const UNTOLD_RECHECK_MS = 15_000
/** The last look comes this long before the time is up, so that it can be answered in time. With less
 *  than twice as much left, it comes halfway. */
const LAST_LOOK_MS = 2_000

export type NegotiationChanges = {
  /** Aborts when the account signs out or is replaced; null is signed out. */
  readonly signedIn: AbortSignal | null
  /** Whether changes are being told now. */
  readonly following: boolean
  onNetworkChanged: (listener: () => void) => () => void
}

export type NegotiationWait = { negotiation: TypedNegotiation; outcome: NegotiationWaitOutcome }

export type NegotiationWaitOptions = {
  /** The signal aborts when the wait ends in any way: the answer is then no longer taken. */
  read: (signal: AbortSignal) => Promise<TypedNegotiation>
  /** The sign-in the wait is for. Taken when it was asked for, before anything was waited for: whoever
   *  signs in after that did not ask. */
  signedIn: AbortSignal
  changes: Pick<NegotiationChanges, 'following' | 'onNetworkChanged'>
  timeoutMs: number
  /** The version the caller has already seen; absent is the one it finds. */
  afterVersion?: number
  /** Aborted when the caller has gone. */
  signal?: AbortSignal
}

const SETTLED: ReadonlySet<string> = new Set(SETTLED_NEGOTIATION_STATES)

/** A refusal stands; anything else, such as a lost connection, may be over by the next look. */
function isRefusal(error: unknown): boolean {
  return (
    error instanceof UcpNotSignedInError ||
    (error instanceof UcpCloudRequestError && [401, 403, 404, 410].includes(error.statusCode))
  )
}

export async function waitForNegotiation({
  read,
  signedIn,
  changes,
  timeoutMs,
  afterVersion,
  signal
}: NegotiationWaitOptions): Promise<NegotiationWait> {
  const due = new AbortController()
  const timer = setTimeout(() => due.abort(), timeoutMs)
  const deadline = Date.now() + timeoutMs
  const ended = AbortSignal.any([signedIn, due.signal, ...(signal ? [signal] : [])])
  /** One read, given up as soon as the wait ends: none starts after that, and none is waited out. */
  const look = async (): Promise<TypedNegotiation> => {
    ended.throwIfAborted()
    return waitForPromiseWithSignal(read(ended), ended)
  }
  const bell = changeBell(changes, ended)
  let latest: TypedNegotiation | undefined
  let lookedLast = false
  try {
    const first = await look()
    const seen = afterVersion ?? first.version
    latest = first
    for (;;) {
      if (SETTLED.has(latest.state)) {
        return { negotiation: latest, outcome: 'settled' }
      }
      if (latest.version > seen || latest.state !== first.state) {
        return { negotiation: latest, outcome: 'changed' }
      }
      const recheck = changes.following ? TOLD_RECHECK_MS : UNTOLD_RECHECK_MS
      const left = deadline - Date.now()
      const untilLastLook = left - Math.min(LAST_LOOK_MS, left / 2)
      const isLastDue = !lookedLast && untilLastLook <= recheck
      // After the last look only a change that is told, or the end, wakes it.
      const told = await bell.next(isLastDue ? untilLastLook : recheck)
      lookedLast ||= isLastDue && !told
      try {
        latest = await look()
      } catch (error) {
        if (ended.aborted || isRefusal(error)) {
          throw error
        }
      }
    }
  } catch (error) {
    if (signedIn.aborted) {
      throw new UcpNotSignedInError()
    }
    if (!ended.aborted) {
      throw error
    }
    if (!latest) {
      throw new Error('Knotport Network did not answer in the time given.')
    }
    return { negotiation: latest, outcome: 'timeout' }
  } finally {
    clearTimeout(timer)
    bell.stop()
  }
}

/** Rings for each change told since it was last waited for, even one told in between. `next` answers
 *  whether it rang, or only the time was up. */
function changeBell(
  changes: NegotiationWaitOptions['changes'],
  ended: AbortSignal
): { next: (withinMs: number) => Promise<boolean>; stop: () => void } {
  let rung = false
  let wake: (() => void) | null = null
  const ring = (): void => {
    rung = true
    wake?.()
  }
  const stopListening = changes.onNetworkChanged(ring)
  ended.addEventListener('abort', ring, { once: true })
  return {
    next: async (withinMs) => {
      if (!rung) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, withinMs)
          wake = () => {
            clearTimeout(timer)
            resolve()
          }
        })
        wake = null
      }
      const told = rung
      rung = false
      return told
    },
    stop: () => {
      stopListening()
      ended.removeEventListener('abort', ring)
    }
  }
}
