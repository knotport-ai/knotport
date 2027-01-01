import * as z from 'zod'
import { BotImportedFromSchema } from './bot-import'
import { BotSharedFromSchema } from './bot-shared-from'
import { BotDeliveriesSchema } from './bot-delivery-policy'
import { BotCodeWorkSchema } from './bot-code-work'
import { GoalRollupModeSchema } from './bot-goal-rollup'
import {
  AGENT_CHAT_PERMISSION_MODES,
  type AgentChatPermissionMode
} from '../agent-launch/permissions/agent-chat-permission-mode'
import { optionalConnectorAvatarUrl } from '../connector-message-asker'
import type { NativeChatAgent } from '../agent-launch/permissions/agent-chat-permission-support'
import { LOCAL_EXECUTION_HOST_ID } from '../execution-host/execution-host'
import { BotLookAroundSchema } from './bot-look-around'
import { BotLaunchSchema } from './bot-launch'
import { BotTidyUpSchema } from '../bot-memory/views'
import { BotOfferAnswerSchema } from './bot-offer-answers'
import { BotCancelledWaitSchema } from './bot-cancelled-waits'
import {
  BotSharePeopleFields,
  BotSharesSchema,
  botItemActivityMarksSchema
} from './bot-team-shares'
import {
  BotChiefOfStaffConfigSchema,
  BotChiefOfStaffScopesSchema,
  type BotChiefOfStaffConfig,
  type BotChiefOfStaffScopes
} from './chief-of-staff-policy'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { githubBrokerRepository } from '../security/github-broker-contract'

export const BotProjectGitHubIssueRepoSchema = lazyZodSchema(() =>
  z.object({
    projectId: z.string().min(1).max(256),
    repoId: z.string().min(1).max(256),
    repository: z.string().refine((value) => githubBrokerRepository(value) === value)
  })
)

/** Native-chat agents a bot cannot run on yet; each waits on a live check of its preamble delivery. */
export const BOT_HELD_BACK_AGENTS = [] as const

/** Bots run in a native chat; every native-chat agent but the held-back ones. */
export const BOT_AGENTS = [
  'claude',
  'codex',
  'antigravity',
  'grok',
  'opencode',
  'omp',
  'pi',
  'cursor',
  'hermes',
  'copilot',
  'opencode2',
  'kimi',
  'kiro',
  'aug',
  'goose',
  'kilo',
  'mimo-code',
  'gemini',
  'droid',
  'qwen-code',
  'cline',
  'devin',
  'codebuddy',
  'dsh',
  'qoder-cn',
  'openai-dots'
] as const satisfies readonly Exclude<NativeChatAgent, (typeof BOT_HELD_BACK_AGENTS)[number]>[]

/** A new bot's automatic agent, by priority: Antigravity is listed right after Codex for display only,
 *  and OpenAI Dots, a cloud connection made on purpose, is never picked for anyone. */
export const BOT_NEW_AGENT_PRIORITY: readonly BotAgent[] = BOT_AGENTS.flatMap((agent) =>
  agent === 'antigravity' || agent === 'openai-dots'
    ? []
    : agent === 'pi'
      ? [agent, 'antigravity' as const]
      : [agent]
)

/** Most agents a bot falls back to after its primary, in order. */
export const BOT_MAX_FALLBACKS = 4

/** One step of a bot's fallback chain: an agent with the model and options picked for it, which
 *  never ride into another agent. Its shape is a bot automation's agent setup. */
export const BotFallbackSchema = lazyZodSchema(() =>
  z.object({ agent: z.enum(BOT_AGENTS), launch: BotLaunchSchema.optional() }).strict()
)

/** The agents a bot moves to, in order, when its primary (`agent` with `launch`) cannot answer. */
export const BotFallbacksSchema = lazyZodSchema(() =>
  z.array(BotFallbackSchema).max(BOT_MAX_FALLBACKS)
)

export const BOT_NAME_MAX_LENGTH = 64
export const BOT_HANDED_PAIRED_WORKSPACES_MAX = 50
export const BOT_MAX_MEMBERS = 200
/** Owner-authorized bots default to full-access (YOLO) unless explicitly configured otherwise. */
export const BOT_DEFAULT_PERMISSION_MODE: AgentChatPermissionMode = 'full-access'

const BotNameText = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .max(BOT_NAME_MAX_LENGTH)
    // The name is written into the bot's files; a line break would forge their structure.
    .refine((name) => !/\p{Cc}/u.test(name), 'Bot names cannot contain control characters')
)

export const BotNameSchema = lazyZodSchema(() =>
  BotNameText.refine((name) => name.length > 0, 'Missing bot name')
)

/** A new bot's name; empty names it `UNNAMED_BOT_NAME`, numbered past the host's bots that hold it. */
export const NewBotNameSchema = BotNameText

/** A person the owner lets ask the bot, by their user id on one connector's service. */
export const BotMemberSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    name: z.string(),
    /** The connector the id belongs to, e.g. `slack`. Absent on entries saved before sources, which are all Slack; any string, so a newer source never voids the bot. */
    source: z.string().min(1).optional(),
    /** The service's workspace the id belongs to: a Linear workspace, or a Slack team. A Slack entry without one is in the bot's first Slack workspace. */
    workspaceId: z.string().min(1).optional(),
    /** The service's picture of them, as it gave it when they were added; Slack's only. */
    avatarUrl: optionalConnectorAvatarUrl,
    /** `app`: another Slack app's bot user, not a person. Absent for a person; an unknown kind reads as absent, so a newer one never voids the bot. */
    kind: z.literal('app').optional().catch(undefined)
  })
)

export const BotNotificationsSchema = lazyZodSchema(() =>
  z.object({
    needsPermission: z.boolean(),
    taskComplete: z.boolean(),
    couldNotFinish: z.boolean()
  })
)

/** The bot's own Slack app, once created; its install state is read from the cloud. */
export const BotSlackAppSchema = lazyZodSchema(() =>
  z.object({ appId: z.string().min(1), teamId: z.string().min(1) })
)

/** The Linear workspace the bot takes requests in, through Knotport's one shared Linear app. */
export const BotLinearSchema = lazyZodSchema(() =>
  z.object({
    workspaceId: z.string().min(1),
    workspaceName: z.string(),
    /** linear.app/<urlKey>, which tells apart workspaces that share a name. */
    urlKey: z.string().optional()
  })
)

/** The bot answers on GitHub, in every installation of Knotport's one shared GitHub app the owner's link can see but the removed ones. */
export const BotGitHubSchema = lazyZodSchema(() =>
  z.object({
    removedInstallationIds: z.array(z.string().min(1)).max(100).optional()
  })
)

/** The account a link was made under; absent on links made before owners were recorded. */
const createBotLinkOwner = () => ({ ownerUserId: z.string().min(1).optional() })

/** Workspaces one connector can hold for a bot. */
export const BOT_MAX_CONNECTOR_WORKSPACES = 8
export const BOT_MAX_SKILL_PROJECTS = 20
const BotSlackLinkSchema = lazyZodSchema(() => BotSlackAppSchema.extend(createBotLinkOwner()))
const BotLinearLinkSchema = lazyZodSchema(() => BotLinearSchema.extend(createBotLinkOwner()))

/** Its choices in order, as Settings offers them. */
export const BOT_ITEMS_STALE_CHOICES = [3, 5, 7, 14, 'never'] as const
export const BotItemsStaleSchema = lazyZodSchema(() =>
  z.union([z.literal(3), z.literal(5), z.literal(7), z.literal(14), z.literal('never')])
)
export type BotItemsStale = z.infer<typeof BotItemsStaleSchema>

/** Non-secret cloud backend configuration for an OpenAI Dot bot; API keys live in encrypted local storage. */
export const BotRemoteConfigSchema = lazyZodSchema(() =>
  z
    .object({
      provider: z.literal('openai-dots'),
      /** OpenAI Agent / Workflow / Prompt ID; optional when a direct model is configured instead. */
      remoteAgentId: z.string().trim().min(1).max(200).optional(),
      /** Direct OpenAI model fallback (e.g. 'gpt-5', 'gpt-4.1') when no saved Agent/Workflow ID is set. */
      model: z.string().trim().min(1).max(120).optional(),
      /** Optional system instructions for direct model mode or supplemental prompt guidance. */
      instructions: z.string().max(16_000).optional(),
      /** Optional custom API base URL override (defaults to https://api.openai.com/v1). */
      apiBaseUrl: z
        .string()
        .url()
        .max(300)
        .refine((value) => value.startsWith('https://') || value.startsWith('http://'), {
          message: 'API base URL must use http or https'
        })
        .optional(),
      /** Whether owner turns attach Knotport Network Remote MCP (/mcp). */
      attachKnotportMcp: z.boolean().optional(),
      /** Non-secret indicator that this bot uses a per-bot encrypted API key override. */
      hasCustomApiKey: z.boolean().optional()
    })
    .refine((value) => Boolean(value.remoteAgentId || value.model), {
      message: 'OpenAI Dot configuration requires either remoteAgentId or model'
    })
)
export type BotRemoteConfig = z.infer<typeof BotRemoteConfigSchema>

export const BotSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    name: BotNameSchema,
    /** v1 bots live on this computer; SSH and WSL hosts come later. */
    hostId: z.literal(LOCAL_EXECUTION_HOST_ID),
    /** The home's name in ~/.knotport/bots, reserved at create; never a path, so it cannot point outside. */
    folder: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    /** The bot's home folder workspace, in the hidden Bots project group. */
    folderWorkspaceId: z.string().min(1),
    agent: z.enum(BOT_AGENTS),
    /** An upload (bot-avatar.ts); anything else, an older Knotport's mascot or emoji included, draws the
     *  generated face. */
    avatar: z.string().nullable(),
    /** Bumped by every picture write and mirrored in the home's bot.json, so the higher of the two survives a
     *  crash. Absent is 0; older hosts drop it. */
    avatarRevision: z.number().int().nonnegative().optional().catch(undefined),
    /** Rotated when an explicit picture choice repairs a lost revision history. */
    avatarRevisionEpoch: z.uuid().optional().catch(undefined),
    paused: z.boolean(),
    /** An owner's override; absent, the bot's chats start like any native chat. */
    permissionMode: z.enum(AGENT_CHAT_PERMISSION_MODES).optional(),
    /** The owner's model and options for `agent`; absent on older bots and dropped by older hosts. */
    // A malformed value reads as unset rather than losing the whole bot.
    launch: BotLaunchSchema.optional().catch(undefined),
    /** The owner's ordered fallbacks after the primary, each with its own model and options; absent
     *  or empty, failover picks any ready agent as it always has. Older hosts drop it, and a
     *  malformed list reads as unset rather than losing the whole bot. */
    fallbacks: BotFallbacksSchema.optional().catch(undefined),
    /** Non-secret remote backend config for cloud-backed bots (e.g. OpenAI Dots). Older hosts drop it. */
    remoteBot: BotRemoteConfigSchema.optional().catch(undefined),
    /** Personal Chief-of-Staff omniscient read, delegation, and top-pin config. Older hosts drop it. */
    chiefOfStaff: BotChiefOfStaffConfigSchema.optional().catch(undefined),
    notifications: BotNotificationsSchema,
    members: z.array(BotMemberSchema).max(BOT_MAX_MEMBERS),
    shares: BotSharesSchema.optional().catch(undefined), // Knotport accounts and invites; members: Slack/GitHub/Linear-only
    /** The first of slackApps, kept for readers that know one workspace (older Knotports, the phone). */
    slack: BotSlackLinkSchema.nullable(),
    /** Every Slack workspace the bot is in, first one first; absent on bots saved before several. */
    slackApps: z.array(BotSlackLinkSchema).max(BOT_MAX_CONNECTOR_WORKSPACES).optional(),
    /** The first of linearWorkspaces, as `slack` is of slackApps. */
    linear: BotLinearLinkSchema.nullable().default(null),
    linearWorkspaces: z.array(BotLinearLinkSchema).max(BOT_MAX_CONNECTOR_WORKSPACES).optional(),
    github: BotGitHubSchema.extend(createBotLinkOwner()).nullable().default(null),
    /** Whether a new Slack thread's chat posts the owner's Knotport messages back to it; absent is on.
     *  Teammates' DMs and group DMs start off whatever this says. */
    slackMirror: z.boolean().optional().catch(undefined),
    /** Set by 0.1.9 and never read since: a discussion turn asks none of the owner's other bots. */
    allowDiscussionConsult: z.boolean().optional().catch(undefined),
    /** The bot may use the Google accounts signed in on its host, for its owner's own requests. Absent is off. */
    google: z.boolean().optional(),
    /** The accounts it may use while `google` is on; absent is every account, now and later. A malformed
     *  list reads as none, never as every account. */
    googleAccounts: z.array(z.string().min(1).max(320)).max(100).optional().catch([]),
    /** Its sessions also take the host's MCP server list (and so its sign-ins); absent is off. Its
     *  owner sets it, or the default every bot gets once; never the bot itself. Older hosts drop it. */
    hostMcpServers: z.boolean().optional().catch(undefined),
    /** Explicit per-bot allowlist of host MCP server names; absent falls back to `hostMcpServers`. */
    allowedMcpServers: z.array(z.string().min(1).max(128)).max(100).optional().catch(undefined),
    /** Host MCP servers turned off for this bot while `hostMcpServers` is on. */
    blockedMcpServers: z.array(z.string().min(1).max(128)).max(100).optional().catch(undefined),
    /** Projects (repo ids) whose skills the bot loads when a chat starts; absent is none. */
    skillProjects: z.array(z.string().min(1)).max(BOT_MAX_SKILL_PROJECTS).optional(),
    /** Optional bound Project id; absent keeps the bot as a standalone folder bot. Older hosts drop it. */
    projectId: z.string().min(1).max(256).optional().catch(undefined),
    /** Owner-selected repository scope. Null is explicit Off; absent is an unset or legacy setting. */
    projectGitHubIssueRepo: BotProjectGitHubIssueRepoSchema.extend({
      grantId: z.uuid().optional()
    })
      .nullable()
      .optional()
      .catch(undefined),
    /** Explicit owner-approved subset of the bound Project's declared secret names this bot may use.
     *  Absent or malformed reads as none — never ambient inheritance. */
    projectSecretGrants: z.array(z.string().min(1).max(128)).max(100).optional().catch([]),
    /** Its place in the sidebar's Bots list, set by a drag; a bot without one follows the placed bots. */
    sidebarOrder: z.number().int().nonnegative().optional(),
    /** The bot's Chat, its one ongoing conversation; null until first opened. */
    chatSessionId: z.string().min(1).nullable().default(null),
    /** Stamped only when New Home replaces a known session. No inference from older closed chats. */
    formerHomes: z
      .array(
        z.object({
          sessionId: z.string().min(1),
          replacedAt: z.number().int().nonnegative(),
          accountId: z.string().min(1).optional()
        })
      )
      .optional()
      .catch(undefined),
    /** Its owner moved the default with Switch Home Chat and future chats: the owner's Home still owes
     *  that move, saved with the default so a restart before the Home commits still makes it. */
    homeSwitchOwed: z.literal(true).optional().catch(undefined),
    /** Look around, once changed; absent is on with the defaults. Older hosts drop it. */
    // A malformed value reads as unset rather than losing the whole bot.
    lookAround: BotLookAroundSchema.optional().catch(undefined),
    /** Nightly Tidy-up of its memory, once turned off (by its owner, or after it kept failing);
     *  absent is on. Older hosts drop it. */
    tidyUp: BotTidyUpSchema.optional().catch(undefined),
    /** Days an untouched ask waits before it moves to Stale (planned items 3× as long), or never;
     *  absent is 5. Older hosts drop it. */
    itemsStale: BotItemsStaleSchema.optional().catch(undefined),
    /** What `bot item deliver` does: `close` the item quietly (absent too), or `ask` its owner to accept it
     *  first. Older hosts drop it and always ask. */
    deliveries: BotDeliveriesSchema.optional().catch(undefined),
    /** Where its proposals are shown: the Superagent's briefing (absent too), or its own chat. Older
     *  hosts drop it. */
    goalRollup: GoalRollupModeSchema.optional().catch(undefined),
    /** Its urgent proposals still come in its own chat while the rest go to the briefing. */
    goalUrgentDirect: z.boolean().optional().catch(undefined),
    /** Who does its longer work: `workers` it starts, or the bot `self`; absent follows the computer's
     *  default. Older hosts drop it. */
    codeWork: BotCodeWorkSchema.optional().catch(undefined),
    /** Only on a listed bot: its computer's default for `codeWork`, for a client on another one. */
    codeWorkDefault: BotCodeWorkSchema.optional().catch(undefined),
    /** The newest item event its owner has seen in its Items tab; absent is none. Older hosts drop it. */
    itemsSeen: z.number().int().nonnegative().optional().catch(undefined),
    ...BotSharePeopleFields,
    /** Activity's read / clear / unread marks on its Needs you items, by item uid, shared by every device
     *  its owner uses. Older hosts drop it. */
    itemActivityMarks: botItemActivityMarksSchema().optional().catch(undefined),
    /** Set at create: the Chat runs first-run setup until SOUL.md is written. Older bots never have it. */
    firstRun: z.literal(true).optional(),
    remoteOfferKickoff: z.literal(true).optional().catch(undefined),
    /** New bots its owner created from this bot's bot-create cards, by card, so each card stays Created
     *  however the new bot is renamed, and can't create a second one. */
    acceptedOffers: z
      .array(z.object({ offerId: z.string().min(1), botId: z.string().min(1) }))
      .optional()
      .catch(undefined),
    /** What its owner answered on its offer cards, by card. */
    offerAnswers: z.array(BotOfferAnswerSchema).optional().catch(undefined),
    /** Workspaces on a paired computer its owner handed it: their store holds the link, so Activity
     *  asks that computer for their agents. An entry whose workspace moved elsewhere is dropped. */
    handedPairedWorkspaces: z
      .array(
        z.object({
          environmentId: z.string().min(1),
          worktreeId: z.string().min(1),
          /** When it was handed over: only a computer's answer asked after this can prove a move away. */
          at: z.number().optional()
        })
      )
      .max(BOT_HANDED_PAIRED_WORKSPACES_MAX)
      .optional()
      .catch(undefined),
    /** Its waits cancelled before they ended, newest last. */
    cancelledWaits: z.array(BotCancelledWaitSchema).optional().catch(undefined),
    /** The other app's bot it was made from, so importing that bot again offers this one. */
    importedFrom: BotImportedFromSchema.optional().catch(undefined),
    /** The shared link it was made from. */
    sharedFrom: BotSharedFromSchema.optional().catch(undefined),
    /** The built-in template it was made from. */
    templateId: z.string().max(64).optional().catch(undefined),
    /** Seed provenance. The two retired IDs remain readable for the upgrade cleanup. */
    defaultPresetId: z
      .enum(['tomorrow', 'ask-anything', 'remember-anything'])
      .optional()
      .catch(undefined),
    createdAt: z.number(),
    updatedAt: z.number()
  })
)

export type BotAgent = (typeof BOT_AGENTS)[number]
export type BotMember = z.infer<typeof BotMemberSchema>
export type BotNotifications = z.infer<typeof BotNotificationsSchema>
export type BotSlackApp = z.infer<typeof BotSlackAppSchema>
export type BotLinear = z.infer<typeof BotLinearSchema>
export type BotGitHub = z.infer<typeof BotGitHubSchema>
export type Bot = z.infer<typeof BotSchema>
export type BotSlackLink = z.infer<typeof BotSlackLinkSchema>
export type BotLinearLink = z.infer<typeof BotLinearLinkSchema>
export {
  BotChiefOfStaffConfigSchema,
  BotChiefOfStaffScopesSchema,
  type BotChiefOfStaffConfig,
  type BotChiefOfStaffScopes
}
