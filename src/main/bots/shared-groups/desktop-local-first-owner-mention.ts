// Local-first owner mention execution for 1:1 Direct Chats and Unified Group Chats.
// Runs the owner's own local unpaused bots immediately without waiting for cloud bot-directory
// sync or an `agent_run.queued` round-trip, while keeping peer bots and non-owner isolation intact.
import type { Bot } from '../../../shared/bot-types'
import {
  extractMessageThread,
  extractMessageThreadId
} from '../../../shared/conversations/message-thread'
import type { AccountId } from '../../../shared/conversations/people'
import type { ChatService } from '../../people/chat/chat-service'
import type { OwnerMessageEnqueuedEvent } from '../../people/chat/chat-service-agent-runs'
import { listPermittedPeerBotsInConversation } from './desktop-shared-group-bot-context'
import type { SharedGroupBotRunner } from './shared-group-bot-runner'
import { sanitizeStepLabel } from './step-label-sanitizer'
import type { SharedGroupBotRunnerDeps } from './shared-group-bot-runner-types'

export function createDesktopLocalFirstRunnerPorts(
  chat: ChatService,
  isCurrent: () => boolean
): Pick<
  SharedGroupBotRunnerDeps,
  'enqueueOfflineBotReply' | 'resolveTriggerClientMessageId' | 'localRunLifecycle'
> {
  return {
    enqueueOfflineBotReply: async ({
      conversationId,
      clientMessageId,
      senderBotId,
      body,
      metadata
    }) => {
      if (!isCurrent()) {
        return
      }
      await chat.enqueueLocalBotReply?.({
        conversationId,
        clientId: clientMessageId,
        senderBotId,
        body,
        metadata
      })
    },
    resolveTriggerClientMessageId: (conversationId, serverMessageId) =>
      chat.agentRuns.resolveTriggerClientMessageId?.(conversationId, serverMessageId) ??
      Promise.resolve(null),
    localRunLifecycle: createDesktopLocalRunLifecycle(chat, isCurrent)
  }
}

export function subscribeDesktopOwnerMentions(args: {
  chat: ChatService
  listBots: () => readonly Bot[]
  resolveAccountName?: (accountId: AccountId) => string | null
  runner: SharedGroupBotRunner
  isCurrent: () => boolean
  canonicalBotHost?: boolean
  logError: (error: unknown) => void
}): () => void {
  if (args.canonicalBotHost || typeof args.chat.agentRuns.onOwnerMessageEnqueued !== 'function') {
    return () => {}
  }
  return args.chat.agentRuns.onOwnerMessageEnqueued((event) => {
    void handleDesktopOwnerMentionEnqueued({ ...args, event }).catch(args.logError)
  })
}

export function createDesktopLocalRunLifecycle(
  chat: ChatService,
  isCurrent: () => boolean
): NonNullable<SharedGroupBotRunnerDeps['localRunLifecycle']> {
  return {
    onStart: (run) => {
      if (!isCurrent()) {
        return
      }
      const nowIso = new Date().toISOString()
      chat.agentRuns.upsertLocalActiveRun?.({
        run_id: run.runId,
        conversation_id: run.conversationId,
        trigger_message_id: run.triggerMessageId,
        delegation_id: null,
        bot_id: run.botId,
        owner_account_id: run.ownerAccountId,
        requester_account_id: run.ownerAccountId,
        trigger_kind: 'mention',
        frozen_identity: {
          conversation_id: run.conversationId,
          trigger_message_id: run.triggerMessageId,
          trigger_message_sequence: 0,
          bot_id: run.botId,
          owner_account_id: run.ownerAccountId,
          requester_account_id: run.ownerAccountId,
          requester_display_name: '',
          is_owner_request: true,
          is_requester_owner_contact: true,
          trigger_kind: 'mention',
          joined_in: false
        },
        state: 'working',
        claimed_device_id: chat.agentRuns.currentDeviceId()?.trim() || 'local-host',
        lease_token: run.runId,
        lease_expires_at: nowIso,
        lease_attempts: 1,
        current_step_label: 'Reading conversation',
        started_at: nowIso,
        created_at: nowIso
      })
      if (run.threadId) {
        chat.agentRuns.updateLocalActiveRun?.(run.runId, { threadId: run.threadId })
      }
    },
    onStep: (runId, event) => {
      if (!isCurrent()) {
        return
      }
      const stepLabel = sanitizeStepLabel(event)
      if (stepLabel) {
        chat.agentRuns.updateLocalActiveRun?.(runId, { state: 'working', stepLabel })
      }
    },
    onEnd: (run) => {
      if (!isCurrent()) {
        return
      }
      const nowIso = new Date().toISOString()
      chat.agentRuns.recordLocalRunEnded?.({
        run_id: run.runId,
        conversation_id: run.conversationId,
        trigger_message_id: run.triggerMessageId,
        delegation_id: null,
        bot_id: run.botId,
        owner_account_id: run.ownerAccountId,
        requester_account_id: run.ownerAccountId,
        trigger_kind: 'mention',
        frozen_identity: {
          conversation_id: run.conversationId,
          trigger_message_id: run.triggerMessageId,
          trigger_message_sequence: 0,
          bot_id: run.botId,
          owner_account_id: run.ownerAccountId,
          requester_account_id: run.ownerAccountId,
          requester_display_name: '',
          is_owner_request: true,
          is_requester_owner_contact: true,
          trigger_kind: 'mention',
          joined_in: false
        },
        state: run.outcome,
        claimed_device_id: null,
        lease_expires_at: null,
        lease_attempts: 1,
        current_step_label: null,
        reply_message_id: null,
        failure_code: null,
        offline_notified_at: null,
        started_at: nowIso,
        completed_at: nowIso,
        created_at: nowIso
      })
    }
  }
}

export async function handleDesktopOwnerMentionEnqueued(args: {
  event: OwnerMessageEnqueuedEvent
  chat: ChatService
  listBots: () => readonly Bot[]
  resolveAccountName?: (accountId: AccountId) => string | null
  runner: SharedGroupBotRunner
  isCurrent: () => boolean
  logError: (error: unknown) => void
}): Promise<void> {
  const { event, chat, listBots, resolveAccountName, runner, isCurrent, logError } = args
  if (!isCurrent()) {
    return
  }
  const snap = chat.snapshot()
  if (snap.status !== 'ready' || snap.accountId !== event.accountId) {
    return
  }
  const group = snap.groups?.find((g) => g.id === event.conversationId)
  const direct = !group
    ? Object.values(snap.conversationsByPeer).find((c) => c?.id === event.conversationId)
    : undefined
  if (!group && !direct) {
    return
  }
  const botMembers = group?.botMembers ?? direct?.botMembers ?? []
  const peerOwnedBotIds = new Set<string>(
    botMembers
      .filter((bm) => bm.membershipState === 'active' && bm.ownerAccountId !== event.accountId)
      .map((bm) => bm.botId)
  )
  const localBots = listBots()
  const mentionedLocalBotIds = [
    ...new Set(
      event.mentions.flatMap((mention) => {
        if (mention.kind !== 'bot' || peerOwnedBotIds.has(mention.botId)) {
          return []
        }
        const local = localBots.find(
          (bot) =>
            bot.id === mention.botId && !bot.paused && (!bot.hostId || bot.hostId === 'local')
        )
        return local ? [mention.botId] : []
      })
    )
  ]
  if (mentionedLocalBotIds.length === 0) {
    return
  }
  const localMessages =
    (await chat.agentRuns.readLocalRecentMessages?.(event.conversationId, 20)) ?? []
  if (!isCurrent()) {
    return
  }
  const triggerThread = extractMessageThread(event.metadata)
  const anchorId = triggerThread?.anchorMessageId ?? null
  const scopedMessages = triggerThread
    ? localMessages.filter(
        (m) =>
          extractMessageThreadId(m.metadata) === triggerThread.id ||
          (anchorId !== null && (m.clientId === anchorId || m.serverId === anchorId))
      )
    : localMessages.filter((m) => extractMessageThreadId(m.metadata) === null)
  const recentMessages = scopedMessages.slice(-12).map((m) => ({
    sequence: m.serverSeq,
    senderId: m.senderId,
    senderName: m.senderKind === 'bot' ? (m.senderBotId ?? 'Bot') : m.senderId,
    senderKind:
      m.senderKind === 'bot'
        ? ('bot' as const)
        : m.senderKind === 'system'
          ? ('system' as const)
          : ('person' as const),
    body: m.body,
    createdAt: m.createdAt
  }))
  const conversationKind = group ? 'group' : 'direct'
  const conversationTitle = group
    ? group.title
    : (resolveAccountName?.(direct!.peerAccountId) ?? 'Direct message')
  const scopeId = group ? group.id : (direct?.peerAccountId ?? event.conversationId)

  for (const botId of mentionedLocalBotIds) {
    const peerBots = listPermittedPeerBotsInConversation({
      chat,
      conversationId: event.conversationId,
      selfBotId: botId,
      resolveAccountName
    })
    void runner
      .runLocalOwnBotTurn({
        conversationId: event.conversationId,
        conversationKind,
        conversationTitle,
        scopeId,
        ownerAccountId: event.accountId,
        botId,
        triggerClientMessageId: event.clientMessageId,
        triggerText: event.body,
        triggerThread,
        recentMessages,
        ...(peerBots.length > 0 ? { peerBots } : {})
      })
      .catch(logError)
  }
}
