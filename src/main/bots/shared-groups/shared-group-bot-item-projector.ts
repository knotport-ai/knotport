// Projects unified group and 1:1 People DM Bot runs into real Bot Items with the same
// full lifecycle as Slack/connector tasks: In progress (`working`) -> Needs you (`needs_you`)
// or Waiting (`waiting`) -> Done (`done`) / Canceled (`canceled`).
import { BOT_ITEM_LIMITS } from '../../../shared/bots/bot-items'
import type { BotItemLineage } from '../../../shared/bots/bot-item-lineage'
import type { BotItemOwnerActionKind } from '../../../shared/bots/bot-item-owner-action'
import type { BotItemWaitsOn } from '../../../shared/bots/bot-item-waits-on'
import type { BotId, ConversationId } from '../../../shared/conversations/chat-view'
import { formatPlainTextPreview } from '../../../shared/text/markdown-preview'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type {
  BotItemAddInput,
  BotItemBotActor,
  BotItemSetInput,
  BotItemWriteOutcome
} from '../bot-items-input'
import type { ResolvedTurnToolPolicy } from './non-owner-tool-policy'
import type { BotItemsPeopleScope } from '../bot-items-people-scope'

export type BotItemOwnerResponseEvent = {
  /** The reply's place in the Item's record; a later watch starts after it. */
  eventId?: number
  text?: string
  canceled?: boolean
}

export type SharedGroupBotItemsPort = {
  add: (
    input: BotItemAddInput,
    actor: BotItemBotActor,
    scope: BotItemsPeopleScope
  ) => Promise<BotItemWriteOutcome>
  set: (
    uid: string,
    changes: BotItemSetInput,
    actor: BotItemBotActor
  ) => Promise<BotItemWriteOutcome>
  close: (
    uid: string,
    to: 'done' | 'canceled',
    note: string | undefined,
    actor: BotItemBotActor,
    actsFor?: BotItemAddInput['actsFor']
  ) => Promise<BotItemWriteOutcome>
  findByLink?: (
    kind: 'delegation' | 'ucp_negotiation' | 'ucp_order',
    ref: string,
    ownerBotId: BotId,
    scope: BotItemsPeopleScope
  ) => Promise<string | null> | string | null
  /** The Item an earlier claim of this run made, kept under the run's id. */
  findRunItem?: (
    runId: string,
    ownerBotId: BotId,
    scope: BotItemsPeopleScope
  ) => Promise<{ uid: string; open: boolean } | null>
  /** Says what an item is part of; the first answer stands. */
  adoptLineage?: (uid: string, lineage: BotItemLineage, scope: BotItemsPeopleScope) => Promise<void>
  comment?: (uid: string, text: string, actor: BotItemBotActor) => Promise<BotItemWriteOutcome>
  getItemNumber?: (uid: string) => Promise<number | null>
  watchOwnerResponse?: (args: {
    itemUid: string
    afterEventId?: number | null
    onResponse: (event: BotItemOwnerResponseEvent) => void
  }) => () => void
}

export const NEEDS_OWNER_QUESTION_MAX = 200

export type SharedGroupItemConversationKind = 'group' | 'direct'

export type ProjectRunItemStartInput = {
  botId: BotId
  sessionId: string
  conversationId: ConversationId
  conversationKind: SharedGroupItemConversationKind
  conversationTitle: string
  triggerText: string
  /** What handed-over work is called; its details stay in the description. */
  subject?: string | null
  policy: ResolvedTurnToolPolicy
  /** The claimed run the Item is for: a later claim of the same run goes on with the same Item. */
  runId?: string | null
  /** The run whose work this one was handed on from. */
  parentRunId?: string | null
  /** The item it is part of, when the sender's bot is this owner's too. */
  parentItemId?: string
  /** The message that asked for it. */
  originMessageId?: string | null
  delegationId?: string | null
  ucpNegotiationId?: string | null
  ucpOrderId?: string | null
}

/** One line of an item as it shows there; an owner's quick reply repeats its question that way. */
export function truncateLine(text: string, max: number): string {
  const plain = formatPlainTextPreview(text, { maxLength: max })
  if (plain) {
    return plain
  }
  const oneLine = text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (oneLine.length <= max) {
    return oneLine
  }
  return `${sliceAtCodeUnitLimit(oneLine, Math.max(1, max - 1))}…`
}

function deriveItemTitle(input: ProjectRunItemStartInput): string {
  const fromTrigger = truncateLine(
    input.subject?.trim() || input.triggerText,
    BOT_ITEM_LIMITS.title
  )
  if (fromTrigger) {
    return fromTrigger
  }
  const fallback =
    input.conversationKind === 'direct'
      ? `Reply in ${input.conversationTitle || 'direct message'}`
      : `Reply in ${input.conversationTitle || 'group chat'}`
  return truncateLine(fallback, BOT_ITEM_LIMITS.title)
}

export class SharedGroupBotItemProjector {
  constructor(private readonly items: SharedGroupBotItemsPort) {}

  private actorOf(botId: BotId, sessionId: string): BotItemBotActor {
    return { kind: 'bot', botId, chatId: sessionId }
  }

  /** The open Item an interrupted claim of this run left behind, back in `working`. */
  async resumeRunItem(args: {
    runId: string
    botId: BotId
    sessionId: string
    scope: BotItemsPeopleScope
  }): Promise<string | null> {
    const kept = await this.items.findRunItem?.(args.runId, args.botId, args.scope)
    if (!kept?.open) {
      return null
    }
    await this.markWorking({ itemUid: kept.uid, botId: args.botId, sessionId: args.sessionId })
    return kept.uid
  }

  /** Closes the open Item of a run that was stopped while this computer was not working on it. */
  async cancelLeftRunItem(args: {
    runId: string
    botId: BotId
    sessionId: string
    scope: BotItemsPeopleScope
    note?: string
  }): Promise<void> {
    const kept = await this.items.findRunItem?.(args.runId, args.botId, args.scope)
    if (kept?.open) {
      const actor = this.actorOf(args.botId, args.sessionId)
      await this.items.close(kept.uid, 'canceled', args.note ?? 'Canceled', actor)
    }
  }

  /** Creates (or reuses an existing linked) Bot Item in `working` (`In progress`) state. */
  async startRunItem(input: ProjectRunItemStartInput): Promise<string> {
    const scope = {
      accountId: input.policy.ownerAccountId,
      conversationId: input.conversationId
    }
    if (this.items.findByLink) {
      const lookupRefs: ['delegation' | 'ucp_negotiation' | 'ucp_order', string][] = []
      if (input.delegationId) {
        lookupRefs.push(['delegation', input.delegationId])
      }
      if (input.ucpOrderId) {
        lookupRefs.push(['ucp_order', input.ucpOrderId])
      }
      if (input.ucpNegotiationId) {
        lookupRefs.push(['ucp_negotiation', input.ucpNegotiationId])
      }
      for (const [kind, ref] of lookupRefs) {
        const existingUid = await this.items.findByLink(kind, ref, input.botId, scope)
        if (existingUid) {
          return existingUid
        }
      }
    }
    const kept = input.runId
      ? await this.items.findRunItem?.(input.runId, input.botId, scope)
      : null
    if (kept?.open) {
      return kept.uid
    }
    const actor = this.actorOf(input.botId, input.sessionId)
    const sourceTitle =
      input.conversationTitle.trim() ||
      (input.conversationKind === 'direct' ? 'Direct message' : 'Group chat')
    const startedIn =
      input.conversationKind === 'direct'
        ? `dm:${input.conversationId}`
        : `group:${input.conversationId}`

    const outcome = await this.items.add(
      {
        ownerBotId: input.botId,
        ...(input.runId && !kept ? { uid: input.runId } : {}),
        chatId: input.sessionId,
        source: { kind: 'chat', title: sourceTitle },
        actsForAccounts: input.policy.actsForAccounts,
        actsFor: input.policy.actsFor,
        title: deriveItemTitle(input),
        description: input.triggerText.trim()
          ? input.triggerText.trim().slice(0, BOT_ITEM_LIMITS.description)
          : undefined,
        status: 'working',
        links: [
          ...(input.delegationId ? [{ kind: 'delegation' as const, ref: input.delegationId }] : []),
          ...(input.ucpNegotiationId
            ? [{ kind: 'ucp_negotiation' as const, ref: input.ucpNegotiationId }]
            : []),
          ...(input.ucpOrderId ? [{ kind: 'ucp_order' as const, ref: input.ucpOrderId }] : [])
        ],
        startedIn,
        lineage: {
          ...(input.parentItemId ? { parentItemId: input.parentItemId } : {}),
          // The run's own item is kept under its id; one made after that closed is still its work.
          ...((input.parentRunId ?? input.runId)
            ? { parentRunId: input.parentRunId ?? input.runId! }
            : {}),
          origin: {
            conversationId: input.conversationId,
            ...(input.runId ? { runId: input.runId } : {}),
            ...(input.originMessageId ? { messageId: input.originMessageId } : {})
          }
        }
      },
      actor,
      scope
    )
    return outcome.uid
  }

  /** Moves the projected Bot Item to `needs_you` when owner approval/input is required. */
  async markNeedsOwner(args: {
    itemUid: string
    botId: BotId
    sessionId: string
    question: string
    context?: string
    options?: readonly string[]
    /** Offers every option alike instead of marking the first as the one to pick. */
    neutralOptions?: boolean
    intent: BotItemOwnerActionKind
  }): Promise<number | null> {
    const actor = this.actorOf(args.botId, args.sessionId)
    const questionLine =
      truncateLine(args.question, NEEDS_OWNER_QUESTION_MAX) || 'Owner approval required'
    const options = (args.options ?? [])
      .map((label) => label.trim())
      .filter((label) => label.length > 0)
      .map((label) => ({ label }))
    const outcome = await this.items.set(
      args.itemUid,
      {
        status: 'needs_you',
        comment: args.context ?? questionLine,
        intent: args.intent,
        ask: {
          questions: [
            {
              prompt: questionLine,
              options,
              ...(options.length > 0 && !args.neutralOptions ? { recommended: 0 } : {})
            }
          ],
          ...(args.context ? { context: args.context } : {}),
          intent: args.intent
        },
        askedInConversation: args.sessionId
      },
      actor
    )
    return outcome.eventId ?? null
  }

  /** Adds a line to the item's own record, without moving it. */
  async note(args: {
    itemUid: string
    botId: BotId
    sessionId: string
    text: string
  }): Promise<void> {
    await this.items.comment?.(args.itemUid, args.text, this.actorOf(args.botId, args.sessionId))
  }

  /** Moves the projected Bot Item to `waiting` when waiting on a remote requester or external check. */
  async markWaiting(args: {
    itemUid: string
    botId: BotId
    sessionId: string
    waitNote: string
    waitsOn?: BotItemWaitsOn
  }): Promise<void> {
    const actor = this.actorOf(args.botId, args.sessionId)
    const note = truncateLine(args.waitNote, BOT_ITEM_LIMITS.wait) || 'Waiting on reply'
    await this.items.set(args.itemUid, { status: 'waiting', note, waitsOn: args.waitsOn }, actor)
  }

  /** Moves a `waiting` or `needs_you` Bot Item back to `working` (`In progress`). */
  async markWorking(args: { itemUid: string; botId: BotId; sessionId: string }): Promise<void> {
    const actor = this.actorOf(args.botId, args.sessionId)
    await this.items.set(args.itemUid, { status: 'working' }, actor)
  }

  /** Settles the projected Bot Item to `done` when the Bot completes and posts its reply. */
  async completeDone(args: {
    itemUid: string
    botId: BotId
    sessionId: string
    summary: string
    policy: ResolvedTurnToolPolicy
  }): Promise<void> {
    const actor = this.actorOf(args.botId, args.sessionId)
    const note = truncateLine(args.summary, BOT_ITEM_LIMITS.text) || 'Replied in chat.'
    await this.items.close(args.itemUid, 'done', note, actor, args.policy.actsFor)
  }

  /** Closes the projected Bot Item as `canceled` on quiet join-in, cancel, or unrecoverable failure. */
  async cancelItem(args: {
    itemUid: string
    botId: BotId
    sessionId: string
    reason: string
    policy: ResolvedTurnToolPolicy
  }): Promise<void> {
    const actor = this.actorOf(args.botId, args.sessionId)
    const reason = truncateLine(args.reason, BOT_ITEM_LIMITS.text) || 'Canceled'
    await this.items.close(args.itemUid, 'canceled', reason, actor, args.policy.actsFor)
  }
}
