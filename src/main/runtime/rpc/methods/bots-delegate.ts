// `bots.delegate`: submits a `bot -> bot` delegation in a shared DM or Group on behalf of a
// verified calling Bot session (from Home Chat, topic chat, shared DM, or Group).
import { sep } from 'node:path'
import type { Bot } from '../../../../shared/bot-types'
import { botOfAddress } from '../../../../shared/bot-roster'
import type { SharedPeerBot } from '../../../../shared/bots/shared-peer-bots'
import {
  BotIdSchema,
  ConversationIdSchema,
  DelegationIdSchema
} from '../../../../shared/conversations/chat-view'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import {
  BotDelegateParams,
  type BotDelegateInput
} from '../../../../shared/rpc-contract/bots-delegate-params'
import { botHomeFolder } from '../../../bots/bot-home'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { listPermittedSharedPeerBots } from '../../../bots/shared-peer-bots'
import { getActiveChatService } from '../../../people/chat/chat-service-slot'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

function resolveBotByCwd(bots: readonly Bot[], callerCwd: string): Bot | null {
  const normalizedCwd = normalizeRuntimePathForComparison(callerCwd)
  const prefixSep = sep === '\\' ? '\\' : '/'
  for (const bot of bots) {
    if (!bot.folderWorkspaceId) {
      continue
    }
    const home = normalizeRuntimePathForComparison(botHomeFolder(bot))
    if (normalizedCwd === home || normalizedCwd.startsWith(`${home}${prefixSep}`)) {
      return bot
    }
  }
  return null
}

function resolveSenderBot(
  params: BotDelegateInput,
  context: RpcContext,
  callerSessionId: string | undefined
): Bot {
  const localBots = context.runtime.bots.list()
  const explicitFrom = params.fromBotId?.trim()
  if (explicitFrom) {
    const matched = botOfAddress(localBots, explicitFrom)
    if (!matched) {
      throw new InvalidArgumentError(
        `No local bot matching --from-bot ${JSON.stringify(explicitFrom)}.`
      )
    }
    return matched
  }
  if (callerSessionId) {
    const bySession = botOfSession(context.runtime.bots, callerSessionId)
    if (bySession) {
      return bySession
    }
  }
  const envBotId = params.callerBotId?.trim()
  if (envBotId) {
    const byEnv = botOfAddress(localBots, envBotId)
    if (byEnv) {
      return byEnv
    }
  }
  const cwd = params.callerCwd?.trim()
  if (cwd) {
    const byCwd = resolveBotByCwd(localBots, cwd)
    if (byCwd) {
      return byCwd
    }
  }
  throw new InvalidArgumentError("Run this from the bot's own chat session.")
}

function ownerMatchesPeer(peer: SharedPeerBot, ownerQuery: string): boolean {
  const q = ownerQuery.toLowerCase()
  const bare = q.startsWith('@') ? q.slice(1) : q
  return (
    peer.ownerDisplayName.toLowerCase() === q ||
    peer.ownerAccountId.toLowerCase() === q ||
    (peer.ownerHandle !== null && peer.ownerHandle.toLowerCase() === bare)
  )
}

function resolveTargetPeerAndConversation(
  params: BotDelegateInput,
  localBots: readonly Bot[],
  sharedPeerBots: readonly SharedPeerBot[]
): { conversationId: string; toBotId: string } {
  const rawTo = params.toBotId.trim()
  const rawConv = params.conversationId?.trim() || undefined
  const rawOwner = params.owner?.trim() || undefined

  const scoped = sharedPeerBots.filter(
    (peer) =>
      (!rawConv || peer.conversationId === rawConv) &&
      (!rawOwner || ownerMatchesPeer(peer, rawOwner))
  )
  const exactIdMatches = scoped.filter((peer) => peer.botId === rawTo)
  const peerMatches =
    exactIdMatches.length > 0
      ? exactIdMatches
      : scoped.filter((peer) => peer.name.toLowerCase() === rawTo.toLowerCase())

  if (peerMatches.length === 1) {
    const [only] = peerMatches
    return { conversationId: rawConv ?? only!.conversationId, toBotId: only!.botId }
  }
  if (peerMatches.length > 1) {
    const distinctBotIds = new Set(peerMatches.map((peer) => peer.botId))
    if (distinctBotIds.size === 1 && !rawConv) {
      const choices = peerMatches
        .map(
          (peer) => `${peer.conversationId} (${peer.conversationKind} "${peer.conversationTitle}")`
        )
        .join(', ')
      throw new InvalidArgumentError(
        `Bot ${JSON.stringify(peerMatches[0]!.name)} (${peerMatches[0]!.botId}) appears in multiple shared conversations. Pass --conversation <id>: ${choices}`
      )
    }
    const choices = peerMatches
      .map(
        (peer) =>
          `bot_id=${peer.botId} (owner=${peer.ownerDisplayName}, conversation=${peer.conversationId})`
      )
      .join('; ')
    throw new InvalidArgumentError(
      `Multiple permitted peer bots match ${JSON.stringify(rawTo)}. Pass --to-bot <bot_id> (or --owner <name>): ${choices}`
    )
  }

  if (!rawConv) {
    throw new InvalidArgumentError(
      `No permitted peer bot matching ${JSON.stringify(rawTo)} was found in your shared conversations. Run \`knotport bot list\` to see available bots and pass --conversation <id> --to-bot <bot_id>.`
    )
  }
  if (!rawOwner) {
    const localMatches = localBots.filter(
      (bot) => bot.id === rawTo || bot.name.toLowerCase() === rawTo.toLowerCase()
    )
    if (localMatches.length === 1) {
      return { conversationId: rawConv, toBotId: localMatches[0]!.id }
    }
    if (localMatches.length > 1) {
      const ids = localMatches.map((bot) => bot.id).join(', ')
      throw new InvalidArgumentError(
        `Multiple local bots match ${JSON.stringify(rawTo)}. Pass --to-bot <bot_id>: ${ids}`
      )
    }
  }
  return { conversationId: rawConv, toBotId: rawTo }
}

export const BOT_DELEGATE_METHOD = defineMethod({
  name: 'bots.delegate',
  permission: 'workspace',
  share: 'not-shared',
  params: BotDelegateParams,
  handler: async (params, context) => {
    const { runtime } = context
    runtime.bots.assertEnabled()
    const callerSessionId =
      context.pairedDeviceId === undefined ? params.callerSessionId?.trim() : undefined
    // Fail closed if a confined non-owner session somehow invokes local CLI delegation.
    if (
      callerSessionId &&
      (callerSessionId.includes('-confined-') ||
        runtime.getSessionConfinementPolicy?.(callerSessionId)?.confined)
    ) {
      throw new InvalidArgumentError(
        'Confined non-owner sessions cannot initiate bot-to-bot handoffs.'
      )
    }
    const senderBot = resolveSenderBot(params, context, callerSessionId)
    const sharedPeerBots = await listPermittedSharedPeerBots().catch(() => [])
    const target = resolveTargetPeerAndConversation(params, runtime.bots.list(), sharedPeerBots)

    const conversationIdParsed = ConversationIdSchema.safeParse(target.conversationId)
    if (!conversationIdParsed.success) {
      throw new InvalidArgumentError('Invalid conversation id.')
    }
    const toBotIdParsed = BotIdSchema.safeParse(target.toBotId)
    if (!toBotIdParsed.success) {
      throw new InvalidArgumentError('Invalid target bot id.')
    }
    const fromBotId = BotIdSchema.parse(senderBot.id)
    if (fromBotId === toBotIdParsed.data) {
      throw new InvalidArgumentError('A bot cannot delegate to itself.')
    }

    let parentDelegationId: ReturnType<typeof DelegationIdSchema.parse> | undefined
    if (params.parentDelegationId?.trim()) {
      const parsedParent = DelegationIdSchema.safeParse(params.parentDelegationId.trim())
      if (!parsedParent.success) {
        throw new InvalidArgumentError('Invalid parent delegation id.')
      }
      parentDelegationId = parsedParent.data
    }

    const chat = getActiveChatService()
    if (!chat) {
      throw new InvalidArgumentError('Knotport Cloud chat is not connected.')
    }

    const res = await chat.delegations.create({
      conversationId: conversationIdParsed.data,
      from: { kind: 'bot', bot_id: fromBotId },
      to: { kind: 'bot', bot_id: toBotIdParsed.data },
      purpose: params.purpose ?? 'handoff',
      subject: params.subject.trim(),
      details: params.brief?.trim() ?? '',
      ...(parentDelegationId ? { parentDelegationId } : {})
    })
    if (!res.ok) {
      switch (res.error.kind) {
        case 'off':
          throw new Error('Knotport Cloud chat is signed out.')
        case 'not-found':
          throw new Error('Conversation or target bot was not found.')
        case 'refused':
          throw new Error(`Delegation refused: ${res.error.reason}`)
        case 'rate-limited':
          throw new Error(`Rate limited. Retry after ${res.error.retryAfterSeconds}s.`)
        case 'unreachable':
          throw new Error('Knotport Cloud chat is unreachable.')
      }
    }
    return {
      delegation: res.value.delegation,
      ...(res.value.runId ? { runId: res.value.runId } : {})
    }
  }
})
