import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { subscribeAgentSubjectReads } from '@/attention/agent-subject-read-actions'
import { callBotRpc } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  botReplyIsLater,
  observedBotReply,
  botReplyReceiptKey,
  replyPane,
  type BotReplyReceipts,
  type BotReplyReceipt
} from '../../../../shared/bots/bot-unread-replies'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

const listeners = new Set<() => void>()
const fallback = new Map<string, string>()
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

function read(key: string): string | null {
  if (fallback.has(key)) {
    return fallback.get(key) ?? null
  }
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function decode(value: string | null): Record<string, BotReplyReceipt> {
  if (!value) {
    return {}
  }
  try {
    const parsed: unknown = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object') {
      return {}
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([, entry]) =>
          Number.isSafeInteger(entry?.sequence) && entry.sequence >= 0 && Number.isFinite(entry?.at)
      )
    )
  } catch {
    return {}
  }
}

// The general activity timestamp is keyed by pane alone. A bot receipt belongs to the
// viewer, host and chat. Persist only positions, never the prompt or response.
export function useBotReplyReceipts(
  bot: Bot | null,
  chats: readonly BotChatTreeChat[] | undefined
): BotReplyReceipts {
  const profile = useAppStore((s) => s.knotportProfileAuthStatus?.activeProfileId)
  const hostId = bot?.hostId
  const folder = bot?.folderWorkspaceId
  const botId = bot?.id
  const key = JSON.stringify(['bot-reply-reads', profile, hostId, bot?.id])
  const stored = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null
  )
  const receipts = useMemo(() => decode(stored), [stored])
  // A read can arrive before the first tree or between two coalesced host reads.
  // Keep it scoped to this viewer and bot and retry on each fresh tree.
  const buffer = useRef<{
    key: string
    byPane: Map<string, Map<string, number | undefined>>
  } | null>(null)
  useEffect(() => {
    if (!hostId || !folder || !botId) {
      return
    }
    if (buffer.current?.key !== key) {
      buffer.current = { key, byPane: new Map() }
    }
    const pending = buffer.current
    const byPane = new Map<string, BotChatTreeChat>()
    for (const chat of chats ?? []) {
      byPane.set(replyPane(chat), chat)
      byPane.set(chatPaneKey(chat.liveSessionId ?? chat.chatId), chat)
    }
    const commit = (
      subjectKey: string,
      receipt: BotReplyReceipt,
      reply?: { sessionId: string; turnId: string }
    ): void => {
      const id = botReplyReceiptKey(hostId, subjectKey)
      const next = decode(read(pending.key))
      const previous = next[id]
      if (previous && !botReplyIsLater(receipt, previous)) {
        return
      }
      next[id] = receipt
      const value = JSON.stringify(next)
      try {
        localStorage.setItem(pending.key, value)
        fallback.delete(pending.key)
      } catch {
        fallback.set(pending.key, value)
      }
      listeners.forEach((notify) => notify())
      if (reply) {
        void callBotRpc({ hostId }, 'bots.chats.seen', {
          sessionIds: [reply.sessionId],
          replies: [reply]
        }).catch(() => undefined)
      }
    }
    const reconcile = (pane: string, ids: Map<string, number | undefined>): void => {
      const chat = byPane.get(pane)
      if (!chat?.replyHistory) {
        if (chat?.turnDone) {
          const at = Math.max(0, ...[...ids.values()].map((observedAt) => observedAt ?? 0))
          if (at > 0) {
            commit(pane, { sequence: 0, at })
          }
        }
        return
      }
      let newest: { receipt: BotReplyReceipt; turnId: string } | undefined
      for (const id of ids.keys()) {
        const observed = observedBotReply(chat, id)
        if (!observed) {
          continue
        }
        if (!newest || botReplyIsLater(observed, newest.receipt)) {
          newest = { receipt: observed, turnId: id }
        }
        ids.delete(id)
      }
      if (!ids.size) {
        pending.byPane.delete(pane)
      }
      if (newest) {
        commit(pane, newest.receipt, {
          sessionId: chat.liveSessionId ?? chat.chatId,
          turnId: newest.turnId
        })
      }
    }
    for (const [pane, ids] of pending.byPane) {
      reconcile(pane, ids)
    }
    return subscribeAgentSubjectReads((reads, _byKey, intent) => {
      for (const { subjectKey, structured } of reads) {
        const chat = byPane.get(subjectKey)
        if (structured) {
          const source =
            structured.target.kind === 'local'
              ? 'local'
              : toRuntimeExecutionHostId(structured.target.environmentId)
          if (source !== hostId) {
            continue
          }
          if (chat?.unseen && !structured.observedTurnId) {
            commit(replyPane(chat), { sequence: 0, at: 0 })
            void callBotRpc({ hostId }, 'bots.chats.seen', {
              sessionIds: [structured.sessionId]
            }).catch(() => undefined)
          }
          if (structured.observedTurnId) {
            if (!chat) {
              const workspace = folderWorkspaceKey(folder)
              const tabs = useAppStore.getState().unifiedTabsByWorktree[workspace]
              if (!tabs?.some((tab) => tab.entityId === structured.sessionId)) {
                continue
              }
            }
            const ids = pending.byPane.get(subjectKey) ?? new Map<string, number | undefined>()
            ids.set(
              structured.observedTurnId,
              structured.observedTurnAt ?? ids.get(structured.observedTurnId)
            )
            pending.byPane.set(subjectKey, ids)
            // Bound observations for sessions outside this bot and turns no longer retained.
            if (ids.size > 32) {
              ids.delete(ids.keys().next().value!)
            }
            if (pending.byPane.size > 256) {
              pending.byPane.delete(pending.byPane.keys().next().value!)
            }
            reconcile(subjectKey, ids)
            continue
          }
        }
        // Only an explicit Mark Read can cover a cached row without transcript evidence.
        if (!chat || intent !== 'explicit') {
          continue
        }
        if (!structured) {
          const state = useAppStore.getState()
          const workspace = folderWorkspaceKey(folder)
          if (state.agentStatusByPaneKey.get(subjectKey)?.worktreeId !== workspace) {
            continue
          }
          const tab = state.unifiedTabsByWorktree[workspace]?.find(
            (item) => item.entityId === (chat.liveSessionId ?? chat.chatId)
          )
          if (
            (tab?.executionHostId ?? state.activeWorkspaceExecutionHostId ?? 'local') !== hostId
          ) {
            continue
          }
        }
        // The newest of either kind, so the quiet dot goes with the number.
        const counted = chat.replyHistory?.turns.at(-1)
        const quiet = chat.replyHistory?.quiet?.at(-1)
        const last = quiet && quiet.at > (counted?.at ?? -1) ? quiet : counted
        commit(
          replyPane(chat),
          {
            sequence: chat.replyHistory?.sequence ?? chat.replyHistory?.turns.length ?? 0,
            at: last?.at ?? chat.turnDone?.at ?? 0
          },
          last ? { sessionId: chat.liveSessionId ?? chat.chatId, turnId: last.id } : undefined
        )
      }
    })
  }, [chats, key, hostId, folder, botId])
  return receipts
}
