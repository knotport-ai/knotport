// The part of an async cache that `read` needs and the separate fields don't have: the newest request's
// failure, whether someone waits for an answer, and who may still ask again.
import {
  createReadFailure,
  reissueReadFailure,
  type ReadFailure
} from '../lib/read-state/make-read-state'

export type CachedAnswer = {
  /** Why the newest load failed, whoever asked for it and whatever it was refused with. */
  failure: ReadFailure | null
  /** What the failed load was asked for. Its retry never asks for another revision. */
  revision: unknown
  /** Someone asked for the load that is out, or for one it has overtaken. */
  refreshing: boolean
}

export const NO_ANSWER: CachedAnswer = { failure: null, revision: undefined, refreshing: false }

/** A component that shows a scope at one revision, and says whether it still does. */
type AnswerOwner = { revision: unknown; isShown: () => boolean }

export type AnswerOwners = Map<string, Set<AnswerOwner>>

type AnswerEntry = {
  answer: CachedAnswer
  /** It changed as a claim ended, in the middle of a commit, where nobody can be told. */
  untold: boolean
  revision: unknown
  /** How the newest load asked, kept only while a retry could need it. */
  fetcher: unknown
  /** Waits for the load that is out, or asks as the newest one did. */
  askAgain: () => void
}

type AnswerCache = {
  entries: ReadonlyMap<string, AnswerEntry>
  answerListeners: ReadonlyMap<string, ReadonlySet<() => void>>
  owners: AnswerOwners
}

function ownersAt(cache: AnswerCache, id: string, revision: unknown): AnswerOwner[] {
  return [...(cache.owners.get(id) ?? [])].filter((owner) => Object.is(owner.revision, revision))
}

/** Whether a component shows the scope at the revision its newest load was for. */
export function isLoadOwned(cache: AnswerCache, id: string, entry: AnswerEntry): boolean {
  return ownersAt(cache, id, entry.revision).length > 0
}

export function tellAnswer(cache: AnswerCache, id: string): void {
  for (const listener of cache.answerListeners.get(id) ?? []) {
    listener()
  }
}

function bindFailure(
  cache: AnswerCache,
  id: string,
  entry: AnswerEntry,
  revision: unknown,
  make: (retry: () => void) => ReadFailure
): ReadFailure {
  const failure = make(() => {
    if (
      ownersAt(cache, id, revision).some(({ isShown }) => isShown()) &&
      cache.entries.get(id) === entry &&
      entry.answer.failure === failure &&
      Object.is(entry.revision, revision)
    ) {
      entry.askAgain()
    }
  })
  return failure
}

export function failedAnswer(
  cache: AnswerCache,
  id: string,
  entry: AnswerEntry,
  cause: unknown
): CachedAnswer {
  const { revision } = entry
  const failure = bindFailure(cache, id, entry, revision, (retry) =>
    createReadFailure(cause, retry)
  )
  return { failure, revision, refreshing: false }
}

export type AnswerSubject = { cache: AnswerCache; id: string; revision: unknown }

/**
 * For `useReadOwner`. Once nobody shows the scope at a revision, the retry of its failure ends and the
 * fetcher of its load goes, and once nobody shows the scope, nobody waits for it.
 */
export function claimAnswer(
  { cache, id, revision }: AnswerSubject,
  isShown: () => boolean
): () => void {
  const owner = { revision, isShown }
  const owners = cache.owners.get(id) ?? new Set()
  cache.owners.set(id, owners)
  owners.add(owner)
  const shown = cache.entries.get(id)
  if (shown?.untold) {
    shown.untold = false
    tellAnswer(cache, id)
  }
  return () => {
    if (!owners.delete(owner)) {
      return
    }
    if (owners.size === 0) {
      cache.owners.delete(id)
    }
    const entry = cache.entries.get(id)
    if (!entry || ownersAt(cache, id, revision).length > 0) {
      return
    }
    if (Object.is(entry.revision, revision)) {
      entry.fetcher = null
    }
    const { failure, revision: failed, refreshing } = entry.answer
    entry.untold = true
    entry.answer = {
      failure:
        failure && Object.is(failed, revision)
          ? bindFailure(cache, id, entry, failed, (retry) => reissueReadFailure(failure, retry))
          : failure,
      revision: failed,
      refreshing: refreshing && owners.size > 0
    }
  }
}
