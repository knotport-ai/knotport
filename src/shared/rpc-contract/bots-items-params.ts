import { Item } from './bot-item-identifiers'
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  BOT_ITEM_COMMENT_FILE_MAX_COUNT,
  BOT_ITEM_LIMITS,
  BOT_ITEM_STATUSES
} from '../bots/bot-items'
import { BotItemAskSchema } from '../bots/bot-item-ask'
import { BOT_ITEM_OWNER_ACTION_KINDS } from '../bots/bot-item-owner-action'
import { BOT_ITEM_WAITS_ON, BOT_ITEM_WAITS_ON_REFUSED } from '../bots/bot-item-waits-on'
import {
  BOT_ITEM_DELIVERY_COMMIT_PATTERN,
  BOT_ITEM_DELIVERY_MATURITIES,
  isBotItemDeliveryBranch
} from '../bots/bot-item-delivery-revision'
import { AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT } from '../agent-session/agent-session-attachments'
import {
  OptionalBoolean,
  OptionalPlainString,
  OptionalPositiveInt,
  OptionalString,
  requiredString
} from './rpc-param-primitives'
export {
  BotItemsOwnerList,
  BotItemsOwnerShow,
  BotItemsOwnerComment,
  BotItemsOwnerRouteRequest,
  BotItemsOwnerRename,
  BotItemsOwnerStatus,
  BotItemsOwnerSnooze,
  BotItemsOwnerDismiss,
  BotItemsOwnerReassign,
  BotItemsOwnerOpened,
  BotItemsOwnerMark,
  BotItemsOwnerResolveLinks,
  BotItemsOwnerSharedRequests,
  BotItemsOwnerSharedSession,
  BotItemsOwnerAnswerSharedQuestion,
  BotItemsOwnerAutoClose
} from './bot-item-owner-params'

// `knotport bot item`: run from a bot's chat, the bot and chat are the caller's; `item` is the number the
// CLI shows, or the item's uid.

const Caller = { callerSessionId: OptionalString, retryRequest: OptionalString }

/** `--file`: absolute paths on the bot's host, copied into the item chat's attachment store. */
const Files = lazyZodSchema(() =>
  z
    .array(z.string().min(1).max(4096))
    .max(AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT + BOT_ITEM_COMMENT_FILE_MAX_COUNT)
    .optional()
)

/** `--supersedes`: the bot's own open items this one replaces, by number (`bots.item-supersedes.v1`). */
const Supersedes = lazyZodSchema(() => z.array(Item).max(BOT_ITEM_LIMITS.supersedes).optional())

export const BotItemsAdd = lazyZodSchema(() =>
  z.object({
    ...Caller,
    title: requiredString('Missing --title'),
    description: OptionalString,
    doneMeans: OptionalString,
    status: z.enum(['planned', 'working']).optional(),
    links: z.array(z.string()).optional(),
    /** `--self-closing`: a lookup or answer with nothing to hand over, which the bot may close itself. */
    selfClosing: OptionalBoolean,
    supersedes: Supersedes,
    /** `--for bot:<name>`: the item is made for that bot, through its request mail. */
    forBot: OptionalString,
    /** With `--for`, that bot's chat; alone, another chat of the caller's bot. */
    chat: OptionalString,
    /** The local desktop's selected destination, verified by the dispatcher and item writer. */
    handoff: z
      .object({ botId: z.string().min(1), sessionId: z.string().min(1), requestId: z.uuid() })
      .optional(),
    /** The desktop Listening picker label. Only the host can resolve it to a launch. */
    listeningReview: z
      .object({
        intentId: z.string().min(1).max(128),
        reviewedScopeVersion: z.number().int().positive()
      })
      .optional(),
    listeningModel: z.string().min(1).max(600).nullable().optional()
  })
)

export const BotItemsSet = lazyZodSchema(() =>
  z.object({
    ...Caller,
    item: Item,
    /** The item version that informed this write. Older hosts drop this field. */
    expectedVersion: z.number().int().positive().optional(),
    title: OptionalString,
    description: OptionalPlainString,
    doneMeans: OptionalPlainString,
    status: z.enum(BOT_ITEM_STATUSES).optional(),
    note: OptionalString,
    /** With `--status canceled`, or `--status done --force`. */
    reason: OptionalString,
    force: OptionalBoolean,
    /** With any `--status`, written as a comment. With `ask`, a readable copy of it that this host does not keep. */
    comment: OptionalString,
    /** With needs-you: the comment's body (`--comment`), its question lines (`--ask`) and quick replies (`--option`). */
    ask: BotItemAskSchema.optional(),
    /** With needs-you: explicit owner-action intent (`verify` | `decision`). */
    intent: z.enum(BOT_ITEM_OWNER_ACTION_KINDS).optional(),
    /** With waiting: what kind of thing it waits on. Older hosts drop this field; older CLIs leave it out. */
    waitsOn: z.enum(BOT_ITEM_WAITS_ON, BOT_ITEM_WAITS_ON_REFUSED).optional(),
    /** `--self-closing`: declares a lookup with nothing to hand over; refused once a worker, PR or
     *  attachment is on the item. */
    selfClosing: OptionalBoolean,
    /** Attached to the comment `comment` or `ask` writes. */
    files: Files
  })
)

/** `bot item deliver`: the result handed over, closing the item unless its owner accepts deliveries or the
 *  bot says this one needs it. The host writes that ask (Accept / Request changes) itself, so a bot can
 *  neither grant nor skip the acceptance. */
export const BotItemsDeliver = lazyZodSchema(() =>
  z.object({
    ...Caller,
    item: Item,
    expectedVersion: z.number().int().positive().optional(),
    /** What changed, where it is and how to check it: the delivery's own words. */
    summary: requiredString('Missing --summary'),
    /** The question line over the Accept / Request changes replies, in place of the default. */
    ask: OptionalString,
    files: Files,
    /** How far the work got (`bots.item-acceptance.v2`); inferred from linked PRs when absent. */
    maturity: z.enum(BOT_ITEM_DELIVERY_MATURITIES).optional(),
    /** The commit it hands over (`bots.item-acceptance.v2`). */
    commit: z
      .string()
      .trim()
      .regex(BOT_ITEM_DELIVERY_COMMIT_PATTERN, '--commit takes a commit hash (7 to 64 hex digits).')
      .optional(),
    /** The branch it hands over (`bots.item-acceptance.v2`). */
    branch: z
      .string()
      .trim()
      .refine(isBotItemDeliveryBranch, '--branch takes a branch name.')
      .optional(),
    /** The owner must accept this one whatever their setting (`bots.item-quiet-delivery.v1`); needs `why`. */
    needsAcceptance: OptionalBoolean,
    why: OptionalPlainString,
    supersedes: Supersedes
  })
)

export const BotItemsComment = lazyZodSchema(() =>
  z
    .object({
      ...Caller,
      item: Item,
      text: z.string(),
      files: Files
    })
    .refine((value) => value.text.trim() || value.files?.length, 'Missing --text or --file')
)

export const BotItemsDone = lazyZodSchema(() =>
  z.object({
    ...Caller,
    item: Item,
    note: OptionalString,
    force: OptionalBoolean,
    reason: OptionalString
  })
)

export const BotItemsCancel = lazyZodSchema(() =>
  z.object({
    ...Caller,
    item: Item,
    reason: requiredString("Canceling needs a reason: --reason '...'"),
    force: OptionalBoolean
  })
)

export const BotItemsLink = lazyZodSchema(() =>
  z.object({
    ...Caller,
    item: Item,
    refs: z
      .array(z.string())
      .min(1, 'Name what to link: dispatch:<id>, pr:<owner/repo#n>, a URL or a path'),
    /** Only checks this caller may link to the item, writing nothing. */
    check: z.boolean().optional()
  })
)

export const BotItemsReassign = lazyZodSchema(() =>
  z.object({
    ...Caller,
    item: Item,
    to: requiredString('Missing --to (use bot:<name> or owner).'),
    chat: OptionalString,
    note: OptionalString,
    expectedVersion: z.number().int().positive().optional()
  })
)

export const BotItemsList = lazyZodSchema(() =>
  z.object({
    callerSessionId: OptionalString,
    botId: OptionalString,
    statuses: z.array(z.enum(BOT_ITEM_STATUSES)).optional(),
    all: OptionalBoolean,
    chat: OptionalString,
    here: OptionalBoolean,
    /** Only items linking this PR, URL or file (a PR URL and `owner/repo#n` match). */
    link: OptionalString,
    /** Every person's items, not only those of whom the calling chat is for. */
    everyone: OptionalBoolean,
    limit: OptionalPositiveInt,
    cursor: OptionalString
  })
)

export const BotItemsShow = lazyZodSchema(() =>
  z.object({
    callerSessionId: OptionalString,
    botId: OptionalString,
    item: Item,
    after: OptionalString,
    limit: OptionalPositiveInt
  })
)

export type BotItemsAddParams = z.infer<typeof BotItemsAdd>
export type BotItemsSetParams = z.infer<typeof BotItemsSet>
export type BotItemsDeliverParams = z.infer<typeof BotItemsDeliver>
export type BotItemsListParams = z.infer<typeof BotItemsList>
