// Who a bot asks when it hands off to, or opens a discussion with, a permitted peer bot: the calling bot,
// the peer and their shared conversation. Shared by `bots.delegate` and `bots.discuss`.
import { sep } from 'node:path'
import type { Bot } from '../../../../shared/bot-types'
import { botOfAddress } from '../../../../shared/bot-roster'
import type { SharedPeerBot } from '../../../../shared/bots/shared-peer-bots'
import {
  BotIdSchema,
  ConversationIdSchema,
  type BotId,
  type ConversationId
} from '../../../../shared/conversations/chat-view'
import {
  isPathInsideOrEqual,
  normalizeRuntimePathForComparison
} from '../../../../shared/file-access/cross-platform-path'
import type {
  CallingBotInput,
  PeerBotCallInput
} from '../../../../shared/rpc-contract/bots-delegate-params'
import { botHomeFolder } from '../../../bots/bot-home'
import { conversationSharedFoldersRoot } from '../../../conversations/conversation-scope'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { publicNameLine } from '../../../bots/shared-groups/conversation-attribution-prompt'
import { listPermittedSharedPeerBots } from '../../../bots/shared-peer-bots'
import { InvalidArgumentError, type RpcContext } from '../core'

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
  params: CallingBotInput,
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
  params: PeerBotCallInput,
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

/** Set when the calling chat answers someone other than the bot's owner. */
export type MemberCall = { conversationId: ConversationId; askedBy: string }

/** What a chat held to someone else may call for: its own bot, in the conversation it answers. Only a
 *  policy the host still holds says so; every other such chat is refused. */
function memberCallOf(
  params: CallingBotInput,
  runtime: RpcContext['runtime'],
  sessionId: string,
  refusal: string
): { bot: Bot; member: MemberCall } {
  const policy = runtime.getSessionConfinementPolicy?.(sessionId)
  const conversationId = policy?.allowPeerBotCalls ? policy.memberConversationId : undefined
  const bot = conversationId ? botOfSession(runtime.bots, sessionId) : null
  if (!policy || !conversationId || !bot) {
    throw new InvalidArgumentError(refusal)
  }
  const from = params.fromBotId?.trim()
  if (from && botOfAddress(runtime.bots.list(), from)?.id !== bot.id) {
    throw new InvalidArgumentError('This chat can only act as its own bot.')
  }
  const asker = policy.actsFor.find((entry) => entry.kind === 'person')
  return {
    bot,
    member: {
      conversationId,
      askedBy: JSON.stringify(
        publicNameLine((asker?.name ?? policy.requesterAccountId).slice(0, 200))
      )
    }
  }
}

function isConversationFolder(cwd: string | undefined): boolean {
  return Boolean(cwd?.trim() && isPathInsideOrEqual(conversationSharedFoldersRoot(), cwd.trim()))
}

/** The bot this is called for. A session held to someone other than its owner acts only for its own bot
 *  in its own conversation (`member`), and is refused where even that is not allowed. */
export function resolveCallingBot(
  params: CallingBotInput,
  context: RpcContext,
  confinedRefusal: string
): { bot: Bot; member: MemberCall | null } {
  const { runtime } = context
  runtime.bots.assertEnabled()
  // The signed principal names the chat even when its command left its session out.
  const callerSessionId =
    context.agentPrincipal?.sessionId ??
    (context.pairedDeviceId === undefined ? params.callerSessionId?.trim() : undefined)
  if (
    callerSessionId &&
    (callerSessionId.includes('-confined-') ||
      runtime.getSessionConfinementPolicy?.(callerSessionId)?.confined)
  ) {
    return memberCallOf(params, runtime, callerSessionId, confinedRefusal)
  }
  // A command from a conversation's folder that names no chat may be a member's: it is never the owner's.
  if (!callerSessionId && isConversationFolder(params.callerCwd)) {
    throw new InvalidArgumentError(
      "This command did not say which chat it runs for. Run it as given, from the bot's own chat."
    )
  }
  return { bot: resolveSenderBot(params, context, callerSessionId), member: null }
}

/** A member's request reaches only another person's bot in the same chat. The owner's own bots would read
 *  it as the owner's request, since the server freezes the sending bot's owner as who is asking. */
function resolveMemberTarget(
  params: PeerBotCallInput,
  member: MemberCall,
  sharedPeerBots: readonly SharedPeerBot[]
): { conversationId: string; toBotId: string } {
  const named = params.conversationId?.trim()
  if (named && named !== member.conversationId) {
    throw new InvalidArgumentError('This chat can only reach bots in its own conversation.')
  }
  const here = sharedPeerBots.filter((peer) => peer.conversationId === member.conversationId)
  const target = resolveTargetPeerAndConversation(
    { ...params, conversationId: member.conversationId },
    [],
    here
  )
  if (!here.some((peer) => peer.botId === target.toBotId)) {
    throw new InvalidArgumentError(
      "That bot takes no requests from this chat's members. Name one of the permitted peer bots here."
    )
  }
  return target
}

export async function resolvePeerBotCall(
  params: PeerBotCallInput,
  context: RpcContext,
  refusals: { confined: string; self: string }
): Promise<{
  senderBot: Bot
  fromBotId: BotId
  toBotId: BotId
  conversationId: ConversationId
  member: MemberCall | null
}> {
  const { runtime } = context
  const { bot: senderBot, member } = resolveCallingBot(params, context, refusals.confined)
  const sharedPeerBots = await listPermittedSharedPeerBots().catch(() => [])
  const target = member
    ? resolveMemberTarget(params, member, sharedPeerBots)
    : resolveTargetPeerAndConversation(params, runtime.bots.list(), sharedPeerBots)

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
    throw new InvalidArgumentError(refusals.self)
  }
  return {
    senderBot,
    fromBotId,
    toBotId: toBotIdParsed.data,
    conversationId: conversationIdParsed.data,
    member
  }
}
