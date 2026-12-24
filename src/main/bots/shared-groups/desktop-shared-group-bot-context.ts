// Reads shared conversation context (history, thread metadata, and permitted peer Bots)
// for `desktop-shared-group-bot-runner.ts` and resolves conversation info for `DelegationItemBridge`.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import type {
  BotId,
  ConversationId,
  MessageView,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import { extractMessageThread } from '../../../shared/conversations/message-thread'
import { burstSpan, projectBurstGroups } from '../../../shared/conversations/burst-group'
import type { AccountId } from '../../../shared/conversations/people'
import type { ChatService } from '../../people/chat/chat-service'
import { burstAround, messagesInThread } from './burst-history'
import { buildConversationHistoryEntries } from './conversation-history-entries'
import { readConversationParticipants } from './conversation-participants'
import { readDelegatedRequest } from './delegated-request'
import { DelegationItemBridge } from './delegation-item-bridge'
import type { DelegationItemBridgePorts } from './delegation-items'
import { desktopHistoryReader } from './desktop-trigger-bursts'
import type {
  SharedGroupBotItemsPort,
  SharedGroupItemConversationKind
} from './shared-group-bot-item-projector'
import type { SharedConversationContextSnapshot } from './shared-group-bot-runner-types'
import {
  SHARED_CONVERSATION_CONTEXT_MAX_MESSAGES,
  type CoMentionedBot,
  type PermittedPeerBotSummary
} from './shared-group-bot-turn-prompt'
import { rememberPeopleBotSession } from './people-owner-turn-context'
import { locateTrigger, readNewestAsTrigger, readOlderUntil } from './trigger-history-page'

export function createDesktopBotSessionBindings(
  chat: ChatService,
  isCurrent: () => boolean = () => true
): {
  getSessionBinding: (conversationId: ConversationId, botId: BotId) => Promise<string | null>
  setSessionBinding: (
    conversationId: ConversationId,
    botId: BotId,
    sessionId: string
  ) => Promise<void>
  ensureMemberSessionId: (conversationId: ConversationId, botId: BotId) => Promise<string>
} {
  const fallback = new Map<string, string>()
  const getSessionBinding = async (
    conversationId: ConversationId,
    botId: BotId
  ): Promise<string | null> => {
    if (!isCurrent()) {
      return null
    }
    const stored = await chat.agentRuns
      .getBotSessionBinding(conversationId, botId)
      .catch(() => null)
    const resolved = isCurrent()
      ? (stored ?? fallback.get(`${conversationId}:${botId}`) ?? null)
      : null
    rememberPeopleBotSession(resolved)
    return resolved
  }
  const setSessionBinding = async (
    conversationId: ConversationId,
    botId: BotId,
    sessionId: string
  ): Promise<void> => {
    if (!isCurrent()) {
      throw new Error('The People account changed before binding the Bot session')
    }
    rememberPeopleBotSession(sessionId)
    fallback.set(`${conversationId}:${botId}`, sessionId)
    await chat.agentRuns
      .setBotSessionBinding(conversationId, botId, sessionId)
      .catch(() => undefined)
  }
  const ensureMemberSessionId = async (
    conversationId: ConversationId,
    botId: BotId
  ): Promise<string> => {
    const existing = await getSessionBinding(conversationId, botId)
    if (existing) {
      return existing
    }
    const created = `bot-group-member-${randomUUID()}`
    await setSessionBinding(conversationId, botId, created)
    return created
  }
  return { getSessionBinding, setSessionBinding, ensureMemberSessionId }
}

export function createDesktopDelegationItemBridge(args: {
  chat: ChatService
  botItems: SharedGroupBotItemsPort
  listBots: () => readonly Bot[]
  ensureMemberSessionId: (conversationId: ConversationId, botId: BotId) => Promise<string>
  resolveAccountName?: (accountId: AccountId) => string | null
  lineageOf?: DelegationItemBridgePorts['lineageOf']
}): DelegationItemBridge {
  return new DelegationItemBridge({
    items: args.botItems,
    findItemByDelegationId: (delegationId, ownerBotId, scope) =>
      args.botItems.findByLink?.('delegation', delegationId, ownerBotId, scope) ?? null,
    isLocalBot: (botId) =>
      args.listBots().some((bot) => bot.id === botId && (!bot.hostId || bot.hostId === 'local')),
    ownerAccountId: () => {
      const snap = args.chat.snapshot()
      return snap.status === 'ready' ? snap.accountId : null
    },
    resolveConversationInfo: (conversationId) =>
      resolveDesktopConversationInfo(args.chat, conversationId, args.resolveAccountName),
    resolveMemberSessionId: args.ensureMemberSessionId,
    lineageOf: args.lineageOf,
    resolveAccountName: args.resolveAccountName,
    resolveBotName: (conversationId, botId) =>
      resolveDesktopBotDisplayName(args.chat, conversationId, botId) ??
      args.listBots().find((bot) => bot.id === botId)?.name ??
      null
  })
}

export function resolveDesktopConversationInfo(
  chat: ChatService,
  conversationId: ConversationId,
  resolveAccountName?: (accountId: AccountId) => string | null
): { kind: SharedGroupItemConversationKind; title: string } {
  const snap = chat.snapshot()
  if (snap.status === 'ready') {
    const group = snap.groups?.find((g) => g.id === conversationId)
    if (group) {
      return { kind: 'group', title: group.title }
    }
    const direct = Object.values(snap.conversationsByPeer).find((c) => c?.id === conversationId)
    if (direct) {
      const peerName = resolveAccountName?.(direct.peerAccountId)
      return { kind: 'direct', title: peerName ?? 'Direct message' }
    }
  }
  return { kind: 'direct', title: 'Direct message' }
}

export function resolveDesktopBotDisplayName(
  chat: ChatService,
  conversationId: ConversationId,
  botId: BotId
): string | null {
  const snap = chat.snapshot()
  if (snap.status !== 'ready') {
    return null
  }
  const group = snap.groups?.find((g) => g.id === conversationId)
  const fromGroup = group?.botMembers?.find((b) => b.botId === botId)
  if (fromGroup) {
    return fromGroup.displayName
  }
  const direct = Object.values(snap.conversationsByPeer).find((c) => c?.id === conversationId)
  const fromDirect = direct?.botMembers?.find((b) => b.botId === botId)
  return fromDirect?.displayName ?? null
}

/** Collects active peer Bots in this conversation that the local owner is permitted to delegate to. */
export function listPermittedPeerBotsInConversation(args: {
  chat: ChatService
  conversationId: ConversationId
  selfBotId?: BotId
  resolveAccountName?: (accountId: AccountId) => string | null
}): PermittedPeerBotSummary[] {
  const snap = args.chat.snapshot()
  if (snap.status !== 'ready') {
    return []
  }
  const viewerAccountId = snap.accountId
  const group = snap.groups?.find((g) => g.id === args.conversationId)
  const direct = !group
    ? Object.values(snap.conversationsByPeer).find((c) => c?.id === args.conversationId)
    : undefined
  const botMembers = group?.botMembers ?? direct?.botMembers ?? []
  const result: PermittedPeerBotSummary[] = []
  for (const member of botMembers) {
    if (member.membershipState !== 'active') {
      continue
    }
    if (args.selfBotId && member.botId === args.selfBotId) {
      continue
    }
    if (member.mentionableBy !== 'members' && member.ownerAccountId !== viewerAccountId) {
      continue
    }
    const ownerDisplayName =
      member.ownerAccountId === viewerAccountId
        ? 'You'
        : (group?.members.find((m) => m.accountId === member.ownerAccountId)?.displayName ??
          args.resolveAccountName?.(member.ownerAccountId) ??
          member.ownerAccountId)
    result.push({
      botId: member.botId,
      name: member.displayName,
      ownerDisplayName,
      ...(member.ownerAccountId === viewerAccountId ? { sameOwner: true as const } : {})
    })
  }
  return result
}

export async function readDesktopConversationContext(args: {
  chat: ChatService
  conversationId: ConversationId
  triggerMessageId: ServerMessageId | null
  triggerSequence?: number
  /** The last message of the request, when it went on after the trigger. */
  throughSequence?: number
  selfBotId?: BotId
  resolveAccountName?: (accountId: AccountId) => string | null
}): Promise<SharedConversationContextSnapshot> {
  const { chat, conversationId, triggerMessageId, selfBotId, resolveAccountName } = args
  const snap = chat.snapshot()
  const group =
    snap.status === 'ready' ? snap.groups?.find((g) => g.id === conversationId) : undefined
  const direct =
    !group && snap.status === 'ready'
      ? Object.values(snap.conversationsByPeer).find((c) => c?.id === conversationId)
      : undefined
  const readPage = desktopHistoryReader(chat, conversationId)
  const located = triggerMessageId
    ? await locateTrigger(
        chat,
        readPage,
        triggerMessageId,
        args.triggerSequence,
        args.throughSequence
      )
    : await readNewestAsTrigger(readPage)
  const { trigger } = located
  const triggerSenderAccountId =
    triggerMessageId &&
    trigger?.conversationId === conversationId &&
    trigger.senderKind === 'person' &&
    trigger.kind === 'text' &&
    !trigger.deletedAt
      ? trigger.senderId
      : undefined
  const triggerThread = extractMessageThread(trigger?.metadata)
  if (triggerThread && triggerMessageId) {
    chat.agentRuns.setLocalActiveRunThreadForTrigger?.(
      conversationId,
      triggerMessageId,
      triggerThread.id
    )
  }
  // Unsent drafts and whatever was sent after the request are no part of what it asked about.
  const lastSequence = Math.max(trigger?.serverSeq ?? 0, args.throughSequence ?? 0)
  const scoped = (page: readonly MessageView[]): MessageView[] =>
    messagesInThread(
      page.filter((m) => m.serverSeq !== null && m.serverSeq <= lastSequence && !m.deletedAt),
      triggerThread
    )
  const loaded = await readOlderUntil(
    readPage,
    located,
    (page) => projectBurstGroups(scoped(page)).length > SHARED_CONVERSATION_CONTEXT_MAX_MESSAGES
  )
  const scopedMessages = scoped(loaded)
  const burst = trigger && triggerSenderAccountId ? burstAround(scopedMessages, trigger) : null
  const peerBots = listPermittedPeerBotsInConversation({
    chat,
    conversationId,
    selfBotId,
    resolveAccountName
  })
  const mentionedBotIds = new Set(
    (trigger?.mentions ?? []).flatMap((entry) => (entry.kind === 'bot' ? [entry.botId] : []))
  )
  const coMentionedBots = ((group ?? direct)?.botMembers ?? []).flatMap(
    ({ botId, displayName, membershipState }): CoMentionedBot[] =>
      membershipState === 'active' && botId !== selfBotId && mentionedBotIds.has(botId)
        ? [{ botId, name: displayName }]
        : []
  )
  const participants = readConversationParticipants({
    snapshot: snap,
    group,
    direct,
    selfBotId,
    resolveAccountName
  })
  const recentMessages = await buildConversationHistoryEntries({
    turns: projectBurstGroups(scopedMessages).slice(-SHARED_CONVERSATION_CONTEXT_MAX_MESSAGES),
    loaded,
    participants,
    readPage
  })
  const delegatedRequest = triggerMessageId ? await readDelegatedRequest(chat, trigger) : null
  return {
    conversationId,
    kind: group ? 'group' : 'direct',
    title: group ? group.title : 'Direct message',
    scopeId: group ? group.id : (direct?.peerAccountId ?? conversationId),
    triggerText: trigger?.body ?? '',
    ...(triggerSenderAccountId ? { triggerSenderAccountId } : {}),
    triggerThread,
    ...(burst
      ? { triggerBurst: { text: burst.text, count: burst.parts.length, span: burstSpan(burst) } }
      : {}),
    ...(delegatedRequest ? { delegatedRequest } : {}),
    participants: participants.active,
    recentMessages,
    ...(peerBots.length > 0 ? { peerBots } : {}),
    ...(coMentionedBots.length > 0 ? { coMentionedBots } : {})
  }
}
