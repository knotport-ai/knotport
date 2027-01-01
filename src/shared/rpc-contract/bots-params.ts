import { botTidyUp, patchTidyUp } from '../bot-memory/views'
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  BOT_AGENTS,
  botMemberSource,
  botSlackApps,
  withoutBotMember,
  withSlackMembersTagged,
  type Bot,
  type BotMember
} from '../bot-types'
import { botMembersFullError, planBotMemberAdds } from '../bots/bot-member-capacity'
import { BotTakeOverSchema } from '../bots/bot-take-over'
import { BotLaunchSchema } from '../bots/bot-launch'
import { botLookAround, patchLookAround } from '../bots/bot-look-around'
import { normalizeChiefOfStaffConfig } from '../bots/chief-of-staff-policy'
import { withBotOfferAnswer } from '../bots/bot-offer-answers'
import { normalizeBotFallbacks } from '../bots/bot-model-chain'
import { type BotCancelledWait, withBotCancelledWait } from '../bots/bot-cancelled-waits'
import { OptionalBoolean, OptionalString, requiredString } from './rpc-param-primitives'
import type { BotCreate, BotDelete, BotUpdate } from './bots-lifecycle-params'

export * from './bots-lifecycle-params'
export * from './bots-memory-params'

/** The bot's Activity rows, as its host builds them. */
export const BotActivityRead = lazyZodSchema(() =>
  z.object({ botId: requiredString('Missing bot id') })
)

/** The bot's chats with their workers; with `chatId`, that chat's next finished workers after `finishedAfter`. */
export const BotChatTreeRead = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    chatId: z.string().optional(),
    /** The last finished worker shown (its settledAt and key); absent reads from the newest. */
    finishedAfter: z.object({ at: z.number(), key: z.string() }).optional()
  })
)
export type BotChatTreeParams = z.infer<typeof BotChatTreeRead>

/** The bot's chats as the desktop sidebar and History sort them. */
export const BotChatSidebarRead = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    /** The sessions on the caller's screen: a chat being viewed is never moved out for inactivity. */
    activeSessionIds: z.array(z.string()).optional()
  })
)

/** Every chat and worker of the bot matched on its host: names, last messages and, with the session
 *  index on, conversation text. */
export const BotChatSearch = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    query: z.string().min(1).max(200),
    limit: z.number().int().positive().max(100).optional(),
    /** Only this person's chats, before the limit: null the owner's, else a teammate's account. */
    person: z.string().nullable().optional()
  })
)
export type BotChatSearchParams = z.infer<typeof BotChatSearch>

/** Each bot's own side chats; `botIds` answers only those (a notice named them), absent every bot. */
export const BOT_CHATS_OWN_MAX_IDS = 500
export const BotChatsOwn = lazyZodSchema(() =>
  z.object({
    botIds: z.array(z.string().min(1)).max(BOT_CHATS_OWN_MAX_IDS).optional()
  })
)

/** Chats the owner opened on a client without a reveal (their tab already open); their bot threads stop being new. */
export const BotChatsSeen = lazyZodSchema(() =>
  z.object({
    sessionIds: z.array(z.string().min(1)).max(100),
    replies: z
      .array(z.object({ sessionId: z.string().min(1), turnId: z.string().min(1).max(1024) }))
      .max(100)
      .optional()
  })
)

/** The bot's Chat: open it (created on first use), or reset it to a new conversation. */
export const BotChat = lazyZodSchema(() => z.object({ botId: requiredString('Missing bot id') }))

/** New Home Chat. `knotport bot new-chat` from a bot's own chat names it by that chat instead. */
export const BotChatReset = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString
  })
)

/** A bot's chats; from a bot's own chat with no botId, that bot's, with the calling chat marked. */
export const BotChats = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    /** Closed chats (earlier Home Chats) too. */
    all: OptionalBoolean
  })
)

/** One of a bot's chats, by the id `knotport bot chats` prints, given its tab in the bot's home again. */
export const BotChatOpen = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    /** The bot by id or name, resolved by the host from its roster alone. */
    bot: OptionalString,
    callerSessionId: OptionalString,
    chatId: requiredString('Missing chat id'),
    /** Make it the active tab; otherwise the tab is shown without taking focus. */
    focus: OptionalBoolean
  })
)

/** Every bot with what it is for; run from a bot's chat, that bot is marked as itself. */
/** `allComputers`: the paired servers' bots too, after this host's own; `withoutChats`: no Chats
 *  line, so no bot's chats are read. */
export const BotRoster = lazyZodSchema(() =>
  z.object({
    callerSessionId: OptionalString,
    allComputers: z.boolean().optional(),
    withoutChats: z.boolean().optional()
  })
)

/** A new conversation with the bot; `agent` runs it on another of the agents a bot can be, and
 *  `launch` seeds its model and session options (such as effort) on cold start.
 *  `newChatId`: a shared teammate's id for this new chat, so their start and their message held while
 *  the host was away open the same one; the owner's starts ignore it. */
export const BotSessionStart = lazyZodSchema(() =>
  BotChat.extend({
    /** Start on the bot's current launch even if a blank chat is already open. */
    fresh: z.boolean().optional(),
    agent: z.enum(BOT_AGENTS).optional(),
    launch: BotLaunchSchema.optional(),
    newChatId: z.string().min(1).max(128).optional()
  })
)

/** The owner handed the bot a workspace, already moved under its home: Knotport tells the bot in its Home
 *  (a bot just made for it) or in a new chat. */
export const BotTakeOverParams = lazyZodSchema(() =>
  BotChat.extend({
    chat: z.enum(['home', 'new']),
    takeOver: BotTakeOverSchema
  })
)

export type BotCreateParams = z.infer<typeof BotCreate>
export type BotUpdateParams = z.infer<typeof BotUpdate>
/** What the host itself may change: an update, the Google toggle, which only google.bot.set sets,
 *  or the host MCP list, which only bots.tools.setHostMcpServers sets. */
export type BotHostUpdates = BotUpdateParams['updates'] &
  Pick<
    Bot,
    'google' | 'googleAccounts' | 'hostMcpServers' | 'allowedMcpServers' | 'blockedMcpServers'
  > &
  Pick<
    Bot,
    'acceptedOffers' | 'handedPairedWorkspaces' | 'itemsSeen' | 'itemActivityMarks' | 'shares'
  > & {
    /** Host-only: a wait of this bot's was cancelled. */
    cancelledWait?: BotCancelledWait
    /** Host-only: the owner's Home owes a move to the default (true), or no longer does (null). */
    homeSwitchOwed?: true | null
  }
export type BotDeleteParams = z.infer<typeof BotDelete>
export { BotAvatarRead, BotAvatarUpload, type BotAvatarUploadParams } from './bot-avatar-params'
export type BotSessionStartParams = z.infer<typeof BotSessionStart>
/** A run that couldn't start, sent again from its card in that chat. */
export const BotRunSendAgainParams = lazyZodSchema(() =>
  BotChat.extend({
    sessionId: requiredString('Missing session id'),
    runId: requiredString('Missing run id')
  })
)

export type BotTakeOverParams = z.infer<typeof BotTakeOverParams>
export type BotChatResetParams = z.infer<typeof BotChatReset>

/** Who can ask after the people an update takes off and adds, applied to the list the host has now.
 *  Throws botMembersFullError, saving nothing, when an add would pass a limit. */
export function applyBotMemberUpdates(
  members: readonly BotMember[],
  updates: Pick<BotUpdateParams['updates'], 'removeMember' | 'removeMembers' | 'addMembers'>
): BotMember[] {
  const { removeMember, removeMembers = [], addMembers = [] } = updates
  let next = [...members]
  for (const key of [...(removeMember ? [removeMember] : []), ...removeMembers]) {
    next = withoutBotMember(next, key)
  }
  const plan = planBotMemberAdds(next, addMembers)
  if (!plan.ok) {
    throw botMembersFullError(plan.full)
  }
  return plan.members
}

/** A null permission mode clears the override, so the bot's chats follow the native chat default. */
export function applyBotUpdates(bot: Bot, updates: BotHostUpdates): Bot {
  const {
    permissionMode,
    launch,
    fallbacks,
    remoteBot,
    chiefOfStaff,
    projectId,
    projectGitHubIssueRepo,
    removeMember,
    removeMembers,
    addMembers,
    lookAround,
    tidyUp,
    offerAnswer,
    cancelledWait,
    homeSwitchOwed,
    codeWork,
    ...rest
  } = updates
  const next: Bot = { ...bot, ...rest }
  if (codeWork === null) {
    delete next.codeWork
  } else if (codeWork) {
    next.codeWork = codeWork
  }
  if (homeSwitchOwed === null) {
    delete next.homeSwitchOwed
  } else if (homeSwitchOwed) {
    next.homeSwitchOwed = true
  }
  if (projectId === null) {
    delete next.projectId
  } else if (projectId !== undefined) {
    next.projectId = projectId
  }
  if (projectGitHubIssueRepo?.projectId === next.projectId && projectGitHubIssueRepo) {
    next.projectGitHubIssueRepo = projectGitHubIssueRepo
  } else if (
    projectGitHubIssueRepo !== undefined ||
    (next.projectId !== bot.projectId && bot.projectGitHubIssueRepo)
  ) {
    next.projectGitHubIssueRepo = null
  }
  if (offerAnswer) {
    next.offerAnswers = withBotOfferAnswer(bot.offerAnswers, offerAnswer)
  }
  if (cancelledWait) {
    next.cancelledWaits = withBotCancelledWait(bot.cancelledWaits, cancelledWait)
  }
  if (lookAround) {
    next.lookAround = patchLookAround(botLookAround(bot), lookAround, Date.now())
  }
  if (tidyUp) {
    next.tidyUp = patchTidyUp(botTidyUp(bot), tidyUp, Date.now())
  }
  next.members = applyBotMemberUpdates(next.members, { removeMember, removeMembers, addMembers })
  // `slack` and `linear` mirror the first of their lists, for readers that know one workspace.
  if (rest.slackApps) {
    next.slack = rest.slackApps[0] ?? null
  } else if (rest.slack !== undefined) {
    next.slackApps = rest.slack ? [rest.slack] : []
  }
  if (next.slackApps) {
    // A workspace's people go with it, so a removed workspace never hands them to another.
    // Untagged people are the first workspace's as it was before this update.
    const first = botSlackApps(bot)[0] ?? botSlackApps(next)[0]
    const teams = new Set(next.slackApps.map((app) => app.teamId))
    const tagged = withSlackMembersTagged({
      members: next.members,
      slack: null,
      slackApps: first ? [first] : []
    }).members
    next.members = tagged.filter(
      (member) =>
        botMemberSource(member) !== 'slack' ||
        member.workspaceId === undefined ||
        teams.has(member.workspaceId)
    )
  }
  if (rest.linearWorkspaces) {
    next.linear = rest.linearWorkspaces[0] ?? null
  } else if (rest.linear !== undefined) {
    next.linearWorkspaces = rest.linear ? [rest.linear] : []
  }
  if (permissionMode === null) {
    delete next.permissionMode
  } else if (permissionMode !== undefined) {
    next.permissionMode = permissionMode
  }
  if (launch) {
    next.launch = launch
  } else if (launch === null || (rest.agent !== undefined && rest.agent !== bot.agent)) {
    delete next.launch
  }
  // A chain never lists its primary or an agent twice, so a new primary drops its own entry.
  const chain = normalizeBotFallbacks(
    next.agent,
    fallbacks === null ? [] : (fallbacks ?? bot.fallbacks)
  )
  if (chain.length > 0) {
    next.fallbacks = chain
  } else {
    delete next.fallbacks
  }
  if (remoteBot) {
    next.remoteBot = remoteBot
  } else if (
    remoteBot === null ||
    (rest.agent !== undefined && rest.agent !== bot.agent && rest.agent !== 'openai-dots')
  ) {
    delete next.remoteBot
  }
  if (chiefOfStaff === null) {
    delete next.chiefOfStaff
  } else if (chiefOfStaff !== undefined) {
    next.chiefOfStaff = normalizeChiefOfStaffConfig(chiefOfStaff)
  }
  return next
}
