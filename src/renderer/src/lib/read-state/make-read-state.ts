// Makes the answers of read-state.ts. Only the shared reads, the stores that keep their own reads, the
// shared failure words and logs import this file (check-read-state-imports.mjs); screens get the types.

/** With a private field, TypeScript refuses an answer written out by hand or spread from another one. It
 *  takes what `Object.assign` copies, though the field is gone from that too. */
abstract class MadeHere {
  readonly #made = true

  static has(value: object): boolean {
    return #made in value && value.#made
  }
}

class FailedRequest extends MadeHere {
  constructor(
    /** One per failed request, however many screens show it and while it is asked again. */
    readonly id: number,
    /** Asks again for what failed, or waits for a request already out for it. Does nothing once no
     *  screen shows what failed, or a newer answer has taken this failure's place. */
    readonly retry: () => void,
    /** It is being asked again. */
    readonly retrying: boolean
  ) {
    super()
  }
}

class LoadingRead extends MadeHere {
  readonly status = 'loading'
}

/** It can't be asked now, such as while its computer isn't connected. Asking again wouldn't help. */
class AwayRead extends MadeHere {
  readonly status = 'away'
}

class FailedRead extends MadeHere {
  readonly status = 'failed'
  constructor(readonly failure: ReadFailure) {
    super()
  }
}

class ReadyRead<T> extends MadeHere {
  readonly status = 'ready'
  constructor(
    readonly value: T,
    /** The newest check failed, so `value` is the last good answer. */
    readonly stale: ReadFailure | null,
    /** Someone asked for a newer answer and it is on its way. A silent check doesn't show here. */
    readonly refreshing: boolean
  ) {
    super()
  }
}

export type ReadFailure = FailedRequest
export type ReadState<T> = LoadingRead | AwayRead | FailedRead | ReadyRead<T>

const LOADING = new LoadingRead()
const AWAY = new AwayRead()

type FailureRecord = { cause: unknown; idle: ReadFailure; retrying: ReadFailure }

const records = new WeakMap<ReadFailure, FailureRecord>()
let lastFailureId = 0

function recordFailure(id: number, cause: unknown, retry: () => void): ReadFailure {
  const idle = new FailedRequest(id, retry, false)
  const retrying = new FailedRequest(id, retry, true)
  const record = { cause, idle, retrying }
  records.set(idle, record)
  records.set(retrying, record)
  return idle
}

/** One failed request. `retry` must ask for the same thing again. */
export function createReadFailure(cause: unknown, retry: () => void): ReadFailure {
  return recordFailure(++lastFailureId, cause, retry)
}

/** The same failure for whoever opens the read next, with a retry of its own. */
export function reissueReadFailure(failure: ReadFailure, retry: () => void): ReadFailure {
  return recordFailure(failure.id, readFailureCause(failure), retry)
}

/** Whether `value` is a failure a loader made; false for a copy, which has lost its cause. */
export function isReadFailure(value: unknown): value is ReadFailure {
  return value instanceof FailedRequest && records.has(value)
}

/** Why a read failed. It can hold raw server text, so only the shared failure words and logs ask. */
export function readFailureCause(failure: ReadFailure): unknown {
  return records.get(failure)?.cause
}

/** Whether a loader made this answer or failure; false for a copy of one. */
export function isMadeByLoader(value: object): boolean {
  return MadeHere.has(value)
}

/** What a read's own bookkeeping amounts to. */
export function readStateFrom<T>({
  available = true,
  answer,
  failure,
  refreshing
}: {
  available?: boolean
  /** The last good answer, or null before the first. */
  answer: { readonly value: T } | null
  /** The newest request's failure, or null when it didn't fail. */
  failure: ReadFailure | null
  refreshing: boolean
}): ReadState<T> {
  if (!available) {
    return AWAY
  }
  const record = failure ? records.get(failure) : undefined
  const shown = record ? (refreshing ? record.retrying : record.idle) : null
  if (answer) {
    return new ReadyRead(answer.value, shown, refreshing)
  }
  return shown ? new FailedRead(shown) : LOADING
}
