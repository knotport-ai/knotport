import type React from 'react'
import type { NativeChatMessage } from '../../../../../../../shared/native-chat/native-chat-types'
import {
  boundNativeChatWindow,
  replaceList,
  type createNativeChatMerger
} from '../../../../../../../shared/native-chat/transcript/streaming/native-chat-merge'
import { mergeNativeChatLiveSession } from '../../../../../../../shared/native-chat/transcript/streaming/native-chat-live-status'
import type { NativeChatLiveSession, ReadState } from './native-chat-live-session-contract'

export const NO_NATIVE_CHAT_ROW_UPDATES: ReadonlyMap<string, NativeChatMessage> = new Map()
export const EMPTY_NATIVE_CHAT_MESSAGES: readonly NativeChatMessage[] = []

let subscriptionCounter = 0

export function nextNativeChatSubscriptionId(): string {
  subscriptionCounter += 1
  return `native-chat-${subscriptionCounter}-${Date.now()}`
}

export function formatNativeChatSourceKey(args: {
  paneKey: string
  runtimeEnvironmentId?: string | null
  agent: string
  sessionId: string | null
  transcriptPath?: string | null
}): string {
  return JSON.stringify([
    args.paneKey,
    args.runtimeEnvironmentId ?? null,
    args.agent,
    args.sessionId,
    args.transcriptPath ?? null
  ])
}

/** Applies in-place row rewrites for currently held rows only, pruning any ids evicted from the window. */
export function mergeBoundedRowUpdates(
  current: ReadonlyMap<string, NativeChatMessage>,
  incoming: readonly NativeChatMessage[],
  baseMessages: readonly NativeChatMessage[],
  liveIndexById: ReadonlyMap<string, number>
): ReadonlyMap<string, NativeChatMessage> {
  if (incoming.length === 0) {
    return current
  }
  const baseIds = new Set<string>()
  for (const message of baseMessages) {
    baseIds.add(message.id)
  }
  const isHeld = (id: string): boolean => liveIndexById.has(id) || baseIds.has(id)
  let changed = false
  const next = new Map<string, NativeChatMessage>()
  for (const [id, message] of current) {
    if (isHeld(id)) {
      next.set(id, message)
    } else {
      changed = true
    }
  }
  for (const message of incoming) {
    if (isHeld(message.id)) {
      next.set(message.id, message)
      changed = true
    }
  }
  if (!changed) {
    return current
  }
  return next.size === 0 ? NO_NATIVE_CHAT_ROW_UPDATES : next
}

/** Trims a ready read state back to the initial window (dropping base when appends were trimmed). */
export function trimReadWindow(
  current: ReadState,
  trimmedAppend: boolean,
  limit: number
): ReadState {
  if (current.phase !== 'ready') {
    return current
  }
  const messages = trimmedAppend ? [] : boundNativeChatWindow(current.messages, limit)
  return messages === current.messages ? current : { ...current, messages }
}

/** Retains only rewrites whose rows remain in the trimmed window. */
export function pruneRowUpdates(
  current: ReadonlyMap<string, NativeChatMessage>,
  read: ReadState,
  trimmedAppend: boolean,
  survivingAppended: readonly NativeChatMessage[],
  limit: number
): ReadonlyMap<string, NativeChatMessage> {
  if (current.size === 0) {
    return current
  }
  const survivingBase =
    read.phase === 'ready' && !trimmedAppend
      ? boundNativeChatWindow(read.messages, limit)
      : EMPTY_NATIVE_CHAT_MESSAGES
  const survivingIds = new Set<string>()
  for (const message of survivingBase) {
    survivingIds.add(message.id)
  }
  for (const message of survivingAppended) {
    survivingIds.add(message.id)
  }
  let pruned = false
  const next = new Map<string, NativeChatMessage>()
  for (const [id, message] of current) {
    if (survivingIds.has(id)) {
      next.set(id, message)
    } else {
      pruned = true
    }
  }
  return pruned ? (next.size === 0 ? NO_NATIVE_CHAT_ROW_UPDATES : next) : current
}

type MergeArgs = Parameters<typeof mergeNativeChatLiveSession>[0]

export function buildNativeChatLiveSession(args: {
  normalizedMessages: MergeArgs['messages']
  assembledMessages: readonly NativeChatMessage[]
  read: ReadState
  sessionId: MergeArgs['sessionId']
  agent: MergeArgs['agent']
  hookState: MergeArgs['hookState']
  hookStateStartedAt: MergeArgs['stateStartedAt']
  transcriptLifecycle: MergeArgs['transcriptLifecycle']
  hookHasWorkingSubagents: MergeArgs['hookHasWorkingSubagents']
  appendedCount: number
  hasMore: boolean
  loadingEarlier: boolean
  olderHistoryGeneration: number
  sourceKey: string
  transcriptSnapshot: number
  loadEarlier: NativeChatLiveSession['loadEarlier']
  trimHistory: NativeChatLiveSession['trimHistory']
}): NativeChatLiveSession {
  const session = mergeNativeChatLiveSession({
    messages: args.normalizedMessages,
    sessionId: args.sessionId,
    agent: args.agent,
    hookState: args.hookState,
    stateStartedAt: args.hookStateStartedAt,
    transcriptLifecycle: args.transcriptLifecycle,
    statusTailMessage: args.assembledMessages.at(-1),
    hookHasWorkingSubagents: args.hookHasWorkingSubagents,
    // Live content outranks stale errors/spinners; apply overrides only before any append (#8401).
    loading: args.read.phase === 'loading' && args.appendedCount === 0,
    ...(args.read.phase === 'error' && args.appendedCount === 0 ? { error: args.read.error } : {})
  })
  return {
    ...session,
    hasMore: args.hasMore,
    loadingEarlier: args.loadingEarlier,
    olderHistoryGeneration: args.olderHistoryGeneration,
    transcriptIdentity: `${args.sourceKey}:${args.transcriptSnapshot}`,
    loadEarlier: args.loadEarlier,
    trimHistory: args.trimHistory,
    readPhase: args.read.phase
  }
}

export function trimNativeChatWindowState(args: {
  merger: ReturnType<typeof createNativeChatMerger>
  read: ReadState
  limit: number
  setRead: React.Dispatch<React.SetStateAction<ReadState>>
  setAppended: React.Dispatch<React.SetStateAction<NativeChatMessage[]>>
  setUpdates: React.Dispatch<React.SetStateAction<ReadonlyMap<string, NativeChatMessage>>>
  setHasMore: React.Dispatch<React.SetStateAction<boolean>>
}): void {
  const bounded = boundNativeChatWindow(args.merger.list, args.limit)
  const trimmedAppend = bounded !== args.merger.list
  args.setRead((current) => trimReadWindow(current, trimmedAppend, args.limit))
  if (trimmedAppend) {
    replaceList(args.merger, bounded)
    args.setAppended(args.merger.list)
  }
  args.setUpdates((current) =>
    pruneRowUpdates(current, args.read, trimmedAppend, bounded, args.limit)
  )
  if (trimmedAppend || (args.read.phase === 'ready' && args.read.messages.length > args.limit)) {
    args.setHasMore(true)
  }
}
