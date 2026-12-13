import { useEffect } from 'react'
import type {
  ConversationId,
  GroupBotMemberView,
  GroupMemberView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  conversationOriginKey,
  type ConversationOrigin
} from '@/store/slices/ui/conversation-associated-tabs'

export type ConversationContextSnapshot = {
  origin: ConversationOrigin
  title: string
  conversationId: ConversationId | null
  folderWorkspaceId?: string | null
  peerName?: string | null
  messages: readonly MessageView[]
  members?: readonly GroupMemberView[]
  botMembers?: readonly GroupBotMemberView[]
  updatedAt: number
}

const MAX_CONTEXT_MESSAGES = 20
const MAX_MESSAGE_CHARS = 800
const MAX_TOTAL_CHARS = 8_000

const snapshotRegistry = new Map<string, ConversationContextSnapshot>()

/** Registers the live message snapshot for an open People DM or Group conversation. */
export function registerConversationContextSnapshot(snapshot: ConversationContextSnapshot): void {
  snapshotRegistry.set(conversationOriginKey(snapshot.origin), snapshot)
}

/** React hook keeping a conversation's live context snapshot registered for '+' menu & handoff. */
export function useRegisterConversationContextSnapshot(
  snapshot: Omit<ConversationContextSnapshot, 'updatedAt'> | null
): void {
  useEffect(() => {
    if (!snapshot) {
      return
    }
    registerConversationContextSnapshot({ ...snapshot, updatedAt: Date.now() })
  }, [snapshot])
}

/** Reads the latest registered message snapshot for a People DM or Group conversation. */
export function getConversationContextSnapshot(
  origin: Pick<ConversationOrigin, 'kind' | 'accountId' | 'originId'>
): ConversationContextSnapshot | null {
  return snapshotRegistry.get(conversationOriginKey(origin)) ?? null
}

export function clearConversationContextSnapshots(): void {
  snapshotRegistry.clear()
}

export function discardConversationContext(
  accountId: AccountId,
  conversationId?: ConversationId
): void {
  for (const [key, snapshot] of snapshotRegistry) {
    if (
      snapshot.origin.accountId === accountId &&
      (!conversationId || snapshot.conversationId === conversationId)
    ) {
      snapshotRegistry.delete(key)
    }
  }
}

function resolveMessageAuthorLabel(
  message: MessageView,
  snapshot: ConversationContextSnapshot
): string {
  if (message.senderKind === 'bot') {
    const bot = snapshot.botMembers?.find((member) => member.botId === message.senderBotId)
    return bot?.displayName ?? 'Bot'
  }
  if (message.senderId === snapshot.origin.accountId) {
    return 'You'
  }
  const member = snapshot.members?.find(
    (entry) => entry.kind === 'person' && entry.accountId === message.senderId
  )
  if (member?.displayName) {
    return member.displayName
  }
  return snapshot.peerName || 'Participant'
}

/** Builds a bounded prompt carrying recent People DM or Group messages when Inherit chat context is ON. */
export function buildConversationInheritedContextPrompt(
  snapshot: ConversationContextSnapshot
): string | null {
  const substantive = snapshot.messages
    .filter((message) => message.kind !== 'event' && message.body.trim().length > 0)
    .slice(-MAX_CONTEXT_MESSAGES)

  const header =
    snapshot.origin.kind === 'people'
      ? `Inherited context from People DM with ${snapshot.title}:`
      : `Inherited context from Group "${snapshot.title}":`

  if (substantive.length === 0) {
    return `${header}\n(No prior messages yet. Help the user with tasks related to this conversation.)`
  }

  const lines: string[] = []
  let totalChars = 0
  for (const message of substantive) {
    const author = resolveMessageAuthorLabel(message, snapshot)
    const rawBody = message.body.trim()
    const body =
      rawBody.length > MAX_MESSAGE_CHARS ? `${rawBody.slice(0, MAX_MESSAGE_CHARS - 1)}…` : rawBody
    const line = `${author}: ${body}`
    if (totalChars + line.length > MAX_TOTAL_CHARS && lines.length > 0) {
      break
    }
    lines.push(line)
    totalChars += line.length + 1
  }

  return [
    header,
    '',
    '```text',
    ...lines,
    '```',
    '',
    'Use this conversation history as background context for what the user asks next.'
  ].join('\n')
}
