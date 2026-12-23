// Pure identity, policy, session ID, and prompt assembly helpers for `P2pPrivateBotRunner`.
import { createHash } from 'node:crypto'
import { botFaceSeed } from '../../shared/bot-avatar'
import type { Bot } from '../../shared/bot-types'
import type { AgentRunFrozenIdentity } from '../../shared/conversations/agent-run-wire'
import {
  BotIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  UuidStringSchema,
  type ConversationId
} from '../../shared/conversations/chat-view'
import {
  burstHistoryMetadata,
  projectBurstGroups,
  type BurstMessage
} from '../../shared/conversations/burst-group'
import { AccountIdSchema } from '../../shared/conversations/people'
import { parseP2pEndpointId, type P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { P2pBotAvatarDescriptor } from '../../shared/p2p/p2p-wire'
import { prepareConversationSharedFolder } from '../bots/shared-groups/conversation-shared-folder'
import {
  resolveTurnToolPolicy,
  type ResolvedTurnToolPolicy
} from '../bots/shared-groups/non-owner-tool-policy'
import type { NonOwnerTrustStore } from '../bots/shared-groups/non-owner-trust-store'
import {
  buildSharedConversationTurnPrompt,
  type ConversationMemoryScopeContext,
  type SharedConversationHistoryEntry
} from '../bots/shared-groups/shared-group-bot-turn-prompt'
import {
  ensureAccountConversationScope,
  readConversationScopeMemory
} from '../conversations/conversation-scope'
import type { PrivateMessageRecord } from './p2p-store-db'

export async function resolveOwnerPrivateMemoryScope(args: {
  localEndpointId: P2pEndpointId
  peerEndpointId: P2pEndpointId
  localAccountId: string
  peerAccountId: string
  peerDisplayName: string | null
  resolveConversationScope?: (input: {
    peerAccountId: string
    peerDisplayName: string | null
  }) => Promise<ConversationMemoryScopeContext | null>
}): Promise<ConversationMemoryScopeContext | null> {
  const loader = args.resolveConversationScope
    ? args.resolveConversationScope({
        peerAccountId: args.peerAccountId,
        peerDisplayName: args.peerDisplayName
      })
    : ensureAccountConversationScope(AccountIdSchema.parse(args.localAccountId), {
        kind: 'people',
        scopeId: args.peerAccountId,
        title: args.peerDisplayName ?? undefined
      }).then(async (scope) => ({
        scopeDir: scope.scopeDir,
        memoryFilePath: scope.memoryFilePath,
        filesDir: scope.filesDir,
        existingMemory: await readConversationScopeMemory(scope.memoryFilePath)
      }))
  const scope = await loader.catch(() => null)
  if (!scope) {
    return null
  }
  const sharedDir = await prepareConversationSharedFolder({
    conversationId: privateConversationId(args.localEndpointId, args.peerEndpointId),
    scopeDir: scope.scopeDir
  }).catch(() => null)
  return { ...scope, sharedDir }
}

const PRIVATE_CONV_NAMESPACE_HEX = '6ba7b8129dad11d180b400c04fd430c8'

function deterministicUuid(namespaceHex: string, seed: string): string {
  const nsBytes = Buffer.from(namespaceHex, 'hex')
  const hash = createHash('sha1').update(nsBytes).update(seed, 'utf8').digest()
  hash[6] = (hash[6]! & 0x0f) | 0x50
  hash[8] = (hash[8]! & 0x3f) | 0x80
  const hex = hash.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

function privateConversationId(
  localEndpointId: P2pEndpointId,
  peerEndpointId: P2pEndpointId
): ConversationId {
  const pairKey = [localEndpointId, peerEndpointId].sort().join('<->')
  return ConversationIdSchema.parse(
    deterministicUuid(PRIVATE_CONV_NAMESPACE_HEX, `private-conv:${pairKey}`)
  )
}

export function privateBotSessionId(
  localEndpointId: P2pEndpointId,
  peerEndpointId: P2pEndpointId,
  botId: string
): string {
  const digest = createHash('sha256')
    .update(`${localEndpointId}:${peerEndpointId}:${botId}`, 'utf8')
    .digest('hex')
    .slice(0, 24)
  return `private-bot-${digest}`
}

export function buildBotAvatarDescriptor(bot: Pick<Bot, 'id' | 'avatar'>): P2pBotAvatarDescriptor {
  return {
    source: 'generated',
    seed: botFaceSeed(bot)
  }
}

const HISTORY_TURNS = 12

type PrivateHistoryRow = BurstMessage & { row: PrivateMessageRecord; sequence: number }

/** The newest turns, oldest first, with a person's short messages in a row read as one turn. */
function readPrivateHistoryTurns(
  rows: readonly PrivateMessageRecord[],
  conversationId: string,
  names: { ownerAccountId: string; peerAccountId: string; peerName: string }
): SharedConversationHistoryEntry[] {
  const messages = rows.map((row, index): PrivateHistoryRow => ({
    row,
    sequence: index + 1,
    clientId: row.messageId,
    conversationId,
    serverSeq: index + 1,
    senderId: row.direction === 'outgoing' ? names.ownerAccountId : names.peerAccountId,
    senderKind: row.senderKind ?? 'person',
    body: row.body,
    mentions: row.mentions,
    metadata: row.threadId ? { thread: { id: row.threadId } } : undefined,
    replyToMessageId: row.replyToMessageId,
    createdAt: row.createdAt
  }))
  return projectBurstGroups(messages)
    .slice(-HISTORY_TURNS)
    .map((item): SharedConversationHistoryEntry => {
      const { row, sequence } = item.kind === 'burst' ? item.burst.parts.at(-1)! : item.message
      const own = row.direction === 'outgoing'
      const isBot = row.senderKind === 'bot'
      return {
        sequence,
        senderKind: isBot ? 'bot' : 'person',
        senderName: isBot ? (row.botMeta?.botName ?? 'Bot') : own ? 'Owner' : names.peerName,
        senderId: isBot
          ? (row.botMeta?.botId ?? 'bot')
          : own
            ? names.ownerAccountId
            : names.peerAccountId,
        ...(item.kind === 'burst'
          ? {
              body: item.burst.text,
              createdAt: item.burst.startedAt,
              burst: burstHistoryMetadata(item.burst)
            }
          : { body: row.body, createdAt: row.createdAt })
      }
    })
}

export function preparePrivateBotTurnContext(args: {
  localEndpointId: P2pEndpointId
  peerEndpointId: P2pEndpointId
  localAccountId?: string | null
  peerDisplayName?: string | null
  bot: Bot
  triggerMessageId: string
  triggerBody: string
  isOwnerRequest: boolean
  historyRows: readonly PrivateMessageRecord[]
  memoryScope?: ConversationMemoryScopeContext | null
  ownerGuidance?: string | null
  ownerApproved?: boolean
  editsWithoutAsking?: boolean
  runsCommandsWithoutAsking?: boolean
  trustStore?: NonOwnerTrustStore
}): {
  conversationId: ConversationId
  sessionId: string
  policy: ResolvedTurnToolPolicy
  prompt: string
  requesterAccountId: string
  requesterDisplayName: string
  buildPrompt: (options?: { ownerGuidance?: string | null; ownerApproved?: boolean }) => string
} {
  const { localEndpointId, peerEndpointId, bot, triggerMessageId, triggerBody, isOwnerRequest } =
    args
  const parsedLocal = parseP2pEndpointId(localEndpointId)
  const parsedPeer = parseP2pEndpointId(peerEndpointId)
  const ownerAccountId = AccountIdSchema.parse(args.localAccountId ?? parsedLocal.entityId)
  const peerAccountId = AccountIdSchema.parse(parsedPeer.entityId)
  const peerName = args.peerDisplayName ?? parsedPeer.entityId

  const conversationId = privateConversationId(localEndpointId, peerEndpointId)
  const normalizedTriggerId = UuidStringSchema.safeParse(triggerMessageId).success
    ? ServerMessageIdSchema.parse(triggerMessageId)
    : ServerMessageIdSchema.parse(
        deterministicUuid(PRIVATE_CONV_NAMESPACE_HEX, `private-msg:${triggerMessageId}`)
      )

  const frozenIdentity: AgentRunFrozenIdentity = {
    conversation_id: conversationId,
    trigger_message_id: normalizedTriggerId,
    trigger_message_sequence: 0,
    bot_id: BotIdSchema.parse(bot.id),
    owner_account_id: ownerAccountId,
    requester_account_id: isOwnerRequest ? ownerAccountId : peerAccountId,
    requester_display_name: isOwnerRequest ? 'Owner' : peerName,
    is_owner_request: isOwnerRequest,
    is_requester_owner_contact: true,
    trigger_kind: 'mention',
    joined_in: false
  }
  const { trustStore } = args
  const policy = resolveTurnToolPolicy(frozenIdentity, {
    ownerCwd: bot.folder,
    editsWithoutAsking: args.editsWithoutAsking,
    runsCommandsWithoutAsking: args.runsCommandsWithoutAsking,
    ...(trustStore
      ? { isTrustedRequester: (botId, accountId) => trustStore.isTrusted(botId, accountId) }
      : {})
  })
  const sessionId = privateBotSessionId(localEndpointId, peerEndpointId, bot.id)

  const recentMessages = readPrivateHistoryTurns(args.historyRows, conversationId, {
    ownerAccountId,
    peerAccountId,
    peerName
  })

  const buildPrompt = (options?: { ownerGuidance?: string | null; ownerApproved?: boolean }) =>
    buildSharedConversationTurnPrompt({
      conversationKind: 'direct',
      conversationTitle: `Private chat with ${peerName}`,
      botName: bot.name,
      frozenIdentity,
      policy,
      triggerText: triggerBody,
      recentMessages,
      memoryScope: args.memoryScope,
      ownerGuidance: options?.ownerGuidance ?? args.ownerGuidance,
      ownerApproved: options?.ownerApproved ?? args.ownerApproved
    })

  return {
    conversationId,
    sessionId,
    policy,
    prompt: buildPrompt(),
    requesterAccountId: frozenIdentity.requester_account_id,
    requesterDisplayName: frozenIdentity.requester_display_name,
    buildPrompt
  }
}
