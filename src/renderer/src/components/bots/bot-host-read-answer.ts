// What the `read` of a shared bot read is made of (bot-host-read-store): the newest value, the newest
// read's failure, whether that is being asked again, and who may still ask. The store's own value, state
// and listeners don't depend on any of this; they take 0, false and '' for no value.
import type { BotRef } from '@/lib/bot-hosts'
import {
  createReadFailure,
  reissueReadFailure,
  type ReadFailure
} from '@/lib/read-state/make-read-state'
import { keepLastBotValue } from './bot-host-read-entry'

export type BotReadAnswer<T> = {
  /** Null before the first value; the store says so with a null of its own. */
  known: { readonly value: T } | null
  /** The newest read's failure, also over a value kept from an earlier visit. */
  failure: ReadFailure | null
  /** A read is queued or running after that failure. A notice a hidden window deferred is neither. */
  retrying: boolean
  /** The bot or its computer was removed. No read failed, and asking again wouldn't help. */
  removed: boolean
}

const NO_ANSWER: BotReadAnswer<never> = {
  known: null,
  failure: null,
  retrying: false,
  removed: false
}

/** An entry's answer, told what happens to the entry. */
export type BotEntryAnswer<T> = {
  current: BotReadAnswer<T>
  /** A value to show while its read still runs. */
  shown: (value: T) => void
  landed: (value: T | null) => void
  failed: (error: unknown) => void
  /** The host no longer lets this value be seen. */
  discarded: () => void
  /** Its value may no longer be shown: it is read again, or its bot is gone. */
  invalidated: (readsAgain: boolean) => void
  /** A read was queued, began or ended. */
  moved: () => void
}

type AnsweredEntry<T> = {
  bot: BotRef
  answer?: BotEntryAnswer<T>
  inFlight: boolean
  scheduled: boolean
}

export function botReadAnswers<T>(
  entries: ReadonlyMap<string, AnsweredEntry<T>>,
  lastValues: Map<string, T>,
  /** How many bots' values are kept after their last surface closes. */
  bound: number,
  request: (bot: BotRef) => void
) {
  const listeners = new Set<() => void>()
  const owners = new Map<string, Set<() => boolean>>()
  // The newest value where that is 0, false or '', which `lastValues` passes over for the one before.
  const falsyValues = new Map<string, T>()
  // What a bot's next surface starts from: the value kept of it, and the mark of a failed check with a
  // retry only that surface can use.
  const kept = new Map<string, BotReadAnswer<T>>()
  const isKept = (key: string): boolean => falsyValues.has(key) || lastValues.has(key)
  const keptAnswer = (key: string): BotReadAnswer<T> =>
    (isKept(key) ? kept.get(key) : undefined) ?? NO_ANSWER

  const retry = (key: string, failure: ReadFailure): void => {
    const entry = entries.get(key)
    if (
      entry?.answer?.current.failure === failure &&
      // A read already queued or running answers this one too; one more could only undo it.
      !entry.inFlight &&
      !entry.scheduled &&
      [...(owners.get(key) ?? [])].some((isShown) => isShown())
    ) {
      request(entry.bot)
    }
  }
  const bind = (key: string, make: (retry: () => void) => ReadFailure): ReadFailure => {
    const failure = make(() => retry(key, failure))
    return failure
  }
  const knownAs = (value: T | null | undefined): BotReadAnswer<T>['known'] =>
    value === null || value === undefined ? null : { value }

  return {
    /** The answer of a new entry, which starts from what was kept. */
    open: (key: string): BotEntryAnswer<T> => {
      const become = (next: BotReadAnswer<T>): void => {
        const { known, failure, retrying, removed } = answer.current
        const sameValue =
          known === next.known ||
          (known !== null && next.known !== null && Object.is(known.value, next.known.value))
        if (
          !sameValue ||
          failure !== next.failure ||
          retrying !== next.retrying ||
          removed !== next.removed
        ) {
          answer.current = next
          listeners.forEach((listener) => listener())
        }
      }
      const answer: BotEntryAnswer<T> = {
        current: keptAnswer(key),
        shown: (value) => become({ ...answer.current, known: knownAs(value), removed: false }),
        landed: (value) => {
          // Null is no value, so the one before it stays the newest, as it does in `lastValues`.
          if (value !== null) {
            falsyValues.delete(key)
            if (bound && !value) {
              keepLastBotValue(falsyValues, key, value, bound)
            }
          }
          become({ ...NO_ANSWER, known: knownAs(value) })
        },
        failed: (error) =>
          become({
            ...NO_ANSWER,
            known: answer.current.known,
            failure: bind(key, (again) => createReadFailure(error, again))
          }),
        discarded: () => {
          falsyValues.delete(key)
          become({ ...answer.current, known: null })
        },
        invalidated: (readsAgain) => {
          falsyValues.delete(key)
          become({ ...NO_ANSWER, removed: !readsAgain })
        },
        moved: () => {
          const entry = entries.get(key)
          if (entry?.answer === answer && answer.current.failure) {
            become({ ...answer.current, retrying: entry.inFlight || entry.scheduled })
          }
        }
      }
      kept.delete(key)
      return answer
    },
    /** The last surface closed: what was kept of the value stays, and stays marked. */
    close: (key: string, answer: BotEntryAnswer<T> | undefined): void => {
      if (isKept(key)) {
        const value = falsyValues.has(key) ? falsyValues.get(key) : lastValues.get(key)
        kept.set(key, {
          ...NO_ANSWER,
          known: knownAs(value),
          failure: answer?.current.failure ?? null
        })
      }
      for (const other of kept.keys()) {
        if (!isKept(other)) {
          kept.delete(other)
        }
      }
    },
    /** A falsy value goes with the one before it, or when there is none, whatever `drop` says of others. */
    dropKept: (drop: (key: string, value: T | null) => boolean): void => {
      for (const [key, value] of lastValues) {
        if (drop(key, value)) {
          lastValues.delete(key)
        }
      }
      for (const key of falsyValues.keys()) {
        if (!lastValues.has(key)) {
          falsyValues.delete(key)
        }
      }
    },
    api: {
      answer: (key: string): BotReadAnswer<T> =>
        entries.get(key)?.answer?.current ?? keptAnswer(key),
      subscribeAnswer: (listener: () => void): (() => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      claimAnswer: (key: string, isShown: () => boolean): (() => void) => {
        const shown = owners.get(key) ?? new Set()
        owners.set(key, shown)
        shown.add(isShown)
        return () => {
          if (!shown.delete(isShown) || shown.size > 0) {
            return
          }
          owners.delete(key)
          // The retries given out end here; whoever shows the bot next gets their own.
          const answer = entries.get(key)?.answer
          const current = answer?.current ?? kept.get(key)
          if (!current?.failure) {
            return
          }
          const { failure } = current
          const next = {
            ...current,
            failure: bind(key, (again) => reissueReadFailure(failure, again))
          }
          if (answer) {
            answer.current = next
          } else {
            kept.set(key, next)
          }
        }
      }
    }
  }
}
