import type { BotRef } from '@/lib/bot-hosts'
import type { BotChangeKind, BotChangeScope } from '../../../../shared/bots/bot-change-scope'
import type { BotReadAnswer } from './bot-host-read-answer'
import type { BotReadSettled } from './bot-read-settled'

/** One host read about a bot (its Activity, its chats tree), shared by every surface showing that bot. */
export type BotHostRead<T> = {
  /** The kinds of change to the bot that can change this read. */
  kinds: readonly BotChangeKind[]
  /** `parts`: only these changed (`BotHostReadOptions`); absent: read whole. */
  request: (bot: BotRef, parts?: readonly string[] | null) => void
  /** More of the value (its next page), read at once in turn with the rest; the value it lands, or
   *  null when that read failed or the last surface closed. */
  requestMore: (bot: BotRef) => Promise<T | null>
  /** A whole read that starts after this ask and finishes within `BOT_READ_SETTLE_MS` of it; uncertain
   *  when that read fails, the time runs out, or the last surface closes. Needs an open surface. */
  requestSettled: (
    bot: BotRef,
    deadline?: number,
    canStart?: () => boolean
  ) => Promise<BotReadSettled<T>>
  /** The parts a notice can have changed in the bot's value; null: read whole. */
  partsOf: (scope: BotChangeScope | undefined, bot: BotRef) => readonly string[] | null
  subscribe: (bot: BotRef, listener: () => void) => () => void
  snapshot: (key: string) => T | null
  /** Ready once a value landed; until then, loading or why none came. */
  state: (key: string) => BotHostReadState
  /** A value landed, but the latest read of it failed: what's shown is the last good one. */
  refreshFailed: (key: string) => boolean
  /** A read of the bot landed since its surfaces opened it (a kept value alone doesn't count). */
  landed: (key: string) => boolean
  /** A read of the bot is scheduled or in flight. */
  reading: (key: string) => boolean
  /** Reading, or owed a read a hidden window deferred: the value may be behind. */
  pending: (key: string) => boolean
  /** Told whenever some bot's `pending` flips; a value's listeners are not. */
  subscribePending: (listener: () => void) => () => void
  /** A notice the window deferred while hidden; pending until the next read starts. */
  noteMissed: (bot: BotRef) => void
  /** What `useBotHostReadState` makes its `read` of. */
  answer: (key: string) => BotReadAnswer<T>
  /** Told whenever some bot's `answer` changes; a value's listeners are not. */
  subscribeAnswer: (listener: () => void) => () => void
  /** For `useReadOwner`: a failure's retry asks only while someone shows the bot. */
  claimAnswer: (key: string, isShown: () => boolean) => () => void
}

export type BotHostReadState = 'loading' | 'ready' | 'failed'

export type BotCacheGuard<T> = {
  discardOnError: (error: unknown) => boolean
  /** Last values outlive their components. Watch their authority for the lifetime of the store. */
  watch: (
    invalidate: (drop: (key: string, value: T | null) => boolean, refresh: boolean) => void
  ) => void
}
