import { resetDecisionWrites } from './decision-writes'
// Single reactive store for cross-bot mirrored task requests and genuine `ask_on_write` connector approvals.
// Syncs immediately across all mounted surfaces via host `bots:changed` events and cross-window BroadcastChannel.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  SharedTaskAnswerResult,
  SharedTaskView
} from '../../../../../shared/bots/shared-task-approval'
import type { WriteApprovalRequest } from '../../../../../shared/context-adapters/types'
import { sayYes } from '../bot-beside-confirmations'

export type SharedRequestsResponse = {
  tasks: SharedTaskView[]
  approvals: WriteApprovalRequest[]
}

let snapshotState: SharedRequestsResponse = { tasks: [], approvals: [] }
let generation = 0
const listeners = new Set<() => void>()
const chatRefreshListeners = new Set<() => void>()
let unsubscribeBotsChanged: (() => void) | null = null
let channel: BroadcastChannel | null = null

function publish(next: SharedRequestsResponse): void {
  snapshotState = next
  for (const listener of listeners) {
    listener()
  }
}

export function readSharedRequests(params?: {
  referencedNumbers?: readonly number[]
  sessionId?: string
}): Promise<SharedRequestsResponse> {
  return callRuntimeRpc<SharedRequestsResponse>(
    ownBotHost().target,
    'bots.items.owner.sharedRequests',
    params ?? {}
  )
}

async function refresh(): Promise<void> {
  if (typeof document !== 'undefined' && document.hidden) {
    return
  }
  const version = ++generation
  try {
    const response = await readSharedRequests()
    if (version !== generation) {
      return
    }
    publish({
      tasks: response?.tasks ?? [],
      approvals: response?.approvals ?? []
    })
  } catch {
    if (version === generation) {
      publish({ tasks: [], approvals: [] })
    }
  }
}

function triggerAllRefreshes(): void {
  void refresh()
  for (const listener of chatRefreshListeners) {
    listener()
  }
}

export function invalidateSharedTaskRequests(): void {
  channel?.postMessage('refresh')
  triggerAllRefreshes()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) {
    void refresh()
    if (typeof window !== 'undefined') {
      unsubscribeBotsChanged = onBotsChanged(
        () => {
          triggerAllRefreshes()
        },
        'local',
        { kinds: ['items'] }
      )
      window.addEventListener('focus', triggerAllRefreshes)
      document.addEventListener('visibilitychange', triggerAllRefreshes)
    }
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('knotport.shared-task-requests')
      channel.onmessage = () => triggerAllRefreshes()
    }
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      generation++
      unsubscribeBotsChanged?.()
      unsubscribeBotsChanged = null
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', triggerAllRefreshes)
        document.removeEventListener('visibilitychange', triggerAllRefreshes)
      }
      channel?.close()
      channel = null
      snapshotState = { tasks: [], approvals: [] }
    }
  }
}

const getSnapshot = (): SharedRequestsResponse => snapshotState

const empty: SharedRequestsResponse = { tasks: [], approvals: [] }
const readEmpty = () => empty
const skip = () => () => {}

export function useSharedTaskRequests(enabled = true): SharedRequestsResponse {
  const read = enabled ? getSnapshot : readEmpty
  return useSyncExternalStore(enabled ? subscribe : skip, read, read)
}

/**
 * Fetches live canonical mirrored requests for a coordinator chat, including both handoff pairs
 * and any specialist tasks referenced via `[title](item:<n>)` in the chat's bot messages.
 */
export function useSharedTaskViewsForChat(
  sessionId: string | null | undefined,
  referencedNumbers: readonly number[]
): SharedTaskView[] {
  const base = useSharedTaskRequests()
  const refKey = referencedNumbers.join(',')
  const [chatTasks, setChatTasks] = useState<SharedTaskView[]>([])

  useEffect(() => {
    if (!sessionId) {
      setChatTasks([])
      return
    }
    let cancelled = false
    const load = (): void => {
      void readSharedRequests({
        sessionId,
        ...(referencedNumbers.length > 0 ? { referencedNumbers } : {})
      })
        .then((response) => {
          if (!cancelled) {
            setChatTasks(response?.tasks ?? [])
          }
        })
        .catch(() => {
          if (!cancelled) {
            setChatTasks([])
          }
        })
    }
    load()
    chatRefreshListeners.add(load)
    return () => {
      cancelled = true
      chatRefreshListeners.delete(load)
    }
    // refKey uniquely identifies referencedNumbers contents
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, refKey])

  if (!sessionId) {
    return []
  }
  const merged = new Map<string, SharedTaskView>()
  for (const view of base.tasks) {
    merged.set(view.id, view)
  }
  for (const view of chatTasks) {
    merged.set(view.id, view)
  }
  return [...merged.values()]
}

export async function answerSharedTaskQuestion(input: {
  itemUid: string
  event: number
  line: number
  option?: number
  text?: string
  requestId?: string
}): Promise<SharedTaskAnswerResult> {
  try {
    return await sayYes([input.itemUid], (confirm) =>
      callRuntimeRpc<SharedTaskAnswerResult>(
        ownBotHost().target,
        'bots.items.owner.answerSharedQuestion',
        { ...input, ...confirm }
      )
    )
  } finally {
    invalidateSharedTaskRequests()
  }
}

export async function decideSharedConnectorApproval(
  requestId: string,
  version: number,
  approve: boolean
): Promise<{ status: string }> {
  try {
    return await callRuntimeRpc<{ status: string }>(
      ownBotHost().target,
      approve ? 'contextAdapters.approveWriteRequest' : 'contextAdapters.rejectWriteRequest',
      { requestId, version }
    )
  } finally {
    invalidateSharedTaskRequests()
  }
}

/** Resets in-memory state (for unit tests). */
export function resetSharedTaskRequestsStore(): void {
  resetDecisionWrites()
  generation++
  snapshotState = { tasks: [], approvals: [] }
  for (const listener of listeners) {
    listener()
  }
}
