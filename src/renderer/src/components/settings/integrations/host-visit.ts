// What one visit to a host's page has heard beside its answer, for the `read` of `useHostRead`. It
// numbers its own requests: `data` and `failed` take whichever came last, also one left over from
// another host.
import { createReadFailure, type ReadFailure } from '@/lib/read-state/make-read-state'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

export type Asked = { target: RuntimeClientTarget; method: string }

export type Heard = {
  /** What it is about, which a render checks: it can still be the host the page has just left. */
  asked: Asked
  /** The host has answered, so the page has a value for it. */
  answered: boolean
  failure: ReadFailure | null
  /** Someone asked for the request that is out, or for one it has overtaken. */
  refreshing: boolean
}

export type HostVisit = {
  heard: Heard
  /** The newest request's number, and whether it is still out. */
  turn: number
  asking: boolean
  /** `data` is this visit's own answer, so that a change to it is one to `read` too. */
  hasData: boolean
  show: (heard: Heard) => void
  /** Whether the page still shows this visit, which a retry must ask first. */
  isShown: () => boolean
  ask: () => void
}

export function openHostVisit(
  asked: Asked,
  page: Pick<HostVisit, 'show' | 'isShown' | 'ask'>
): HostVisit {
  const heard = { asked, answered: false, failure: null, refreshing: false }
  return { heard, turn: 0, asking: false, hasData: false, ...page }
}

/** Nothing that is still out may land any more. */
export function closeHostVisit(visit: HostVisit): void {
  visit.turn += 1
}

function hear(visit: HostVisit, next: Partial<Heard>): void {
  const before = visit.heard
  const heard = { ...before, ...next }
  visit.heard = heard
  const knows = ({ answered, failure }: Heard): boolean => answered || failure !== null
  const same =
    heard.failure === before.failure &&
    heard.refreshing === before.refreshing &&
    heard.answered === before.answered
  // While nothing is known, whether someone asked makes no difference to what shows.
  if (!same && (knows(heard) || knows(before))) {
    visit.show(heard)
  }
}

/** Asks again for a failure still on show; a request already out answers it instead. */
function retry(visit: HostVisit, failure: ReadFailure): void {
  if (visit.heard.failure !== failure || !visit.isShown()) {
    return
  }
  if (visit.asking) {
    hear(visit, { refreshing: true })
  } else {
    visit.ask()
  }
}

/**
 * A request the page sends, `waitedFor` by someone or not. Returns what takes its outcome, and
 * `answered` tells whether the answer is this visit's newest.
 */
export function startHostRequest(
  visit: HostVisit,
  waitedFor: boolean
): { answered: () => boolean; refused: (error: unknown) => void } {
  const turn = ++visit.turn
  const refreshing = waitedFor || (visit.asking && visit.heard.refreshing)
  visit.asking = true
  hear(visit, { refreshing })
  const settle = (outcome: Partial<Heard>): void => {
    visit.asking = false
    hear(visit, { ...outcome, refreshing: false })
  }
  return {
    answered: () => {
      const newest = turn === visit.turn
      if (newest) {
        settle({ answered: true, failure: null })
      }
      return newest
    },
    refused: (error) => {
      if (turn === visit.turn) {
        const failure = createReadFailure(error, () => retry(visit, failure))
        settle({ failure })
      }
    }
  }
}

/** A change to the answer is newer than any request still out. */
export function dropHostRequests(visit: HostVisit): void {
  visit.turn += 1
  visit.asking = false
  hear(visit, { refreshing: false })
}
