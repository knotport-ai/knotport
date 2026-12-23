// Reads a trigger's group of short messages from the desktop's stored history.
import type { ConversationId } from '../../../shared/conversations/chat-view'
import { extractMessageThread } from '../../../shared/conversations/message-thread'
import type { ChatService } from '../../people/chat/chat-service'
import { burstAround, messagesInThread } from './burst-history'
import type { TriggerBurstPorts, TriggerBurstSnapshot } from './trigger-burst-hold'
import type { ReadHistoryPage } from './trigger-history-page'

/** Room for a full group and whatever other people said meanwhile. */
const TRIGGER_BURST_PAGE = 40

export function desktopHistoryReader(
  chat: ChatService,
  conversationId: ConversationId
): ReadHistoryPage {
  const snap = chat.snapshot()
  const isGroup = snap.status === 'ready' && snap.groups?.some((g) => g.id === conversationId)
  return async (options) => {
    const page = isGroup
      ? await chat.groups.groupHistory(conversationId, options)
      : await chat.history(conversationId, options)
    return page.ok ? page.value : null
  }
}

/** The group a trigger is part of as stored right now, whether or not it can still grow. */
async function readDesktopTriggerBurst(
  chat: ChatService,
  { conversationId, triggerMessageId }: { conversationId: ConversationId; triggerMessageId: string }
): Promise<TriggerBurstSnapshot | null> {
  const page = await desktopHistoryReader(chat, conversationId)({ limit: TRIGGER_BURST_PAGE })
  const trigger = page?.messages.find((m) => m.serverId === triggerMessageId)
  if (!page || !trigger) {
    return null
  }
  const scoped = messagesInThread(
    page.messages.filter((m) => m.serverSeq !== null && !m.deletedAt),
    extractMessageThread(trigger.metadata)
  )
  const parts = burstAround(scoped, trigger)?.parts ?? [trigger]
  return { parts, isTail: scoped.at(-1)?.clientId === parts.at(-1)?.clientId }
}

export function createDesktopTriggerBursts(chat: ChatService): TriggerBurstPorts {
  return {
    readBurst: (trigger) => readDesktopTriggerBurst(chat, trigger),
    onConversationChanged: (listener) => chat.conversationChanges.subscribe(listener)
  }
}
