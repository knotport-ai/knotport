// Holds a discussion turn for the bot's own owner: which local bot answer may go out, and the envoy's
// questions. Asked on the discussion's Bot Item and on the in-chat card, and never shown to the peer.
import type {
  SharedBotDisclosureBasis,
  SharedBotPendingApprovalKind
} from '../../../shared/bots/shared-bot-pending-approvals'
import { raceOwnerApproval } from '../shared-groups/owner-approval-race'
import {
  sharedBotPendingApprovals,
  type NonOwnerPreExecutionResponse
} from '../shared-groups/shared-bot-pending-approvals'
import {
  NEEDS_OWNER_QUESTION_MAX,
  truncateLine
} from '../shared-groups/shared-group-bot-item-projector'
import { sanitizeExternalBotReply } from '../shared-groups/outbound-reply-sanitizer'
import {
  classifyOutgoing,
  DISCLOSURE_REASON_TEXT,
  privateInstructionsOf,
  wordsOf,
  type OutgoingClassification
} from './discussion-disclosure'
import { DISCUSSION_TURN_MAX_CHARS } from '../../../shared/conversations/discussion'
import { truncateAtSentence } from './discussion-directive'
import type { DiscussionLedgerRecord } from './discussion-ledger-table'
import type { DiscussionRun } from './discussion-ports'

export const DISCUSSION_OWNER_WAIT_MS = 30 * 60_000
export const SHARE_LABEL = 'Share'
export const KEEP_PRIVATE_LABEL = 'Keep private'

// A discussion update that arrives meanwhile must not take the item out of `Needs you`.
const pendingDecisions = new Map<string, number>()
const pendingKey = (delegationId: string, botId: string) => `${delegationId}:${botId}`

export function isDiscussionOwnerDecisionPending(delegationId: string, botId: string): boolean {
  return pendingDecisions.has(pendingKey(delegationId, botId))
}

export async function whileOwnerDecides<T>(
  delegationId: string,
  botId: string,
  wait: () => Promise<T>
): Promise<T> {
  const key = pendingKey(delegationId, botId)
  pendingDecisions.set(key, (pendingDecisions.get(key) ?? 0) + 1)
  try {
    return await wait()
  } finally {
    const left = (pendingDecisions.get(key) ?? 1) - 1
    if (left > 0) {
      pendingDecisions.set(key, left)
    } else {
      pendingDecisions.delete(key)
    }
  }
}

/** The item repeats its question before a quick reply; only the reply itself is the owner's. */
function ownerReplyText(raw: string, question: string): string {
  const prefix = `${truncateLine(question, NEEDS_OWNER_QUESTION_MAX)} → `
  return (raw.startsWith(prefix) ? raw.slice(prefix.length) : raw).trim()
}

/** A shorter reply on the item is an answer to the question, never the turn itself. */
const MIN_REPLACEMENT_WORDS = 4

const NOT_SENT_NOTE = `Your reply was not sent. Choose one of the options, or write the full text to send.`
const YOUR_TEXT_NOTE = 'This is your text. Nothing is sent until you share it.'

/** The option a text names, offered or not, so its label is never taken for the turn. */
function labelIn(text: string): typeof SHARE_LABEL | typeof KEEP_PRIVATE_LABEL | null {
  const said = wordsOf(text).join(' ')
  return (
    ([SHARE_LABEL, KEEP_PRIVATE_LABEL] as const).find((label) => label.toLowerCase() === said) ??
    null
  )
}

type OwnerDecision =
  | { kind: 'aborted' }
  | { kind: 'timed_out' }
  | { kind: 'declined' }
  | { kind: 'accepted' }
  /** `item` is a reply typed where nothing showed it as the text to send. */
  | { kind: 'text'; text: string; from: 'card' | 'item' }

async function askOwner(
  run: DiscussionRun,
  ask: {
    promptId: string
    kind: SharedBotPendingApprovalKind
    question: string
    /** On the item, where one block holds everything. */
    context: string
    /** On the card, which shows the text and what is said about it apart. */
    detail: string
    requestText?: string
    disclosure?: SharedBotDisclosureBasis
    options: readonly string[]
    peerOwnerName: string
  }
): Promise<OwnerDecision> {
  const { claimed, deps, projector, sessionId, bot } = run
  const botId = claimed.bot_id
  let from: 'card' | 'item' = 'card'
  return whileOwnerDecides(run.discussion.delegation_id, botId, async () => {
    const itemUid = await run.ensureRunItem()
    const questionEventId =
      projector && itemUid
        ? await projector.markNeedsOwner({
            itemUid,
            botId,
            sessionId,
            question: ask.question,
            context: ask.context,
            options: ask.options,
            neutralOptions: true,
            intent: 'decision'
          })
        : null
    const itemNumber = itemUid
      ? ((await deps.botItems?.getItemNumber?.(itemUid).catch(() => null)) ?? null)
      : null
    run.heartbeat.pushLabel('Waiting for owner approval')
    const settlement = await raceOwnerApproval({
      registry: deps.approvalRegistry ?? sharedBotPendingApprovals,
      entry: {
        sessionId,
        promptId: ask.promptId,
        botId,
        botName: bot.name,
        conversationId: claimed.conversation_id,
        ownerAccountId: run.policy.ownerAccountId,
        runId: claimed.run_id,
        kind: ask.kind,
        title: ask.question,
        detail: ask.detail,
        requesterDisplayName: ask.peerOwnerName,
        ...(ask.requestText !== undefined ? { requestText: ask.requestText } : {}),
        ...(ask.disclosure ? { disclosure: ask.disclosure } : {}),
        ...(itemUid ? { itemUid } : {}),
        ...(itemNumber !== null ? { itemNumber } : {}),
        createdAt: deps.now?.() ?? Date.now()
      },
      signal: run.active.controller.signal,
      itemUid,
      questionEventId,
      watchItemOwnerResponse: deps.botItems?.watchOwnerResponse,
      parseItemReply: ({ text, canceled }): NonOwnerPreExecutionResponse | null => {
        if (canceled) {
          return { decision: 'deny' }
        }
        const answer = ownerReplyText(text ?? '', ask.question)
        if (!answer) {
          return null
        }
        const picked = ask.options.find((option) => option === labelIn(answer))
        if (picked) {
          return { decision: picked === KEEP_PRIVATE_LABEL ? 'deny' : 'approve' }
        }
        from = 'item'
        return { decision: 'approve', guidance: answer }
      },
      timeoutMs: run.port.ownerWaitMs ?? DISCUSSION_OWNER_WAIT_MS
    })
    if (settlement.kind !== 'response') {
      return settlement
    }
    if (projector && itemUid) {
      await projector.markWorking({ itemUid, botId, sessionId })
    }
    const { decision, guidance } = settlement.response
    if (decision === 'deny') {
      return { kind: 'declined' }
    }
    const text = guidance?.trim()
    return text ? { kind: 'text', text, from } : { kind: 'accepted' }
  })
}

/** The envoy's one question for its owner. */
export function askOwnerQuestion(
  run: DiscussionRun,
  args: { question: string; peerOwnerName: string }
): Promise<OwnerDecision> {
  return askOwner(run, {
    promptId: `ask:${run.claimed.run_id}`,
    kind: 'question',
    question: `Your bot has a question before it answers ${args.peerOwnerName}'s Bot`,
    context: args.question,
    detail: args.question,
    options: [],
    peerOwnerName: args.peerOwnerName
  })
}

/** Why the owner is asked: whose private answers may be in the text, and what the text itself shows. */
function basisOf(
  ledger: readonly DiscussionLedgerRecord[],
  { level, reasons }: OutgoingClassification
): SharedBotDisclosureBasis {
  const sources = ledger.flatMap((record) =>
    record.kind === 'consult' && record.outcome === 'answered' ? [record.specialistName] : []
  )
  return {
    sources: [...new Set(sources)],
    usesOwnerAnswer: ledger.some((record) => record.kind === 'owner_answer'),
    contains: reasons.filter((reason) => reason !== 'consulted' && reason !== 'owner_answer'),
    blocked: level === 'L2'
  }
}

/** The basis as the Bot Item shows it. */
function basisText({ sources, usesOwnerAnswer, contains, blocked }: SharedBotDisclosureBasis) {
  const from = [...sources, ...(usesOwnerAnswer ? ['your answer'] : [])]
  const seen = contains.map((reason) => DISCLOSURE_REASON_TEXT[reason]).join(' · ')
  return [
    ...(from.length > 0 ? [`Based on: ${from.join(' · ')}`] : []),
    ...(blocked
      ? [`Can't be shared as written. It contains: ${seen}`]
      : seen
        ? [`It mentions: ${seen}`]
        : [])
  ].join('\n')
}

export type OutgoingDecision = {
  /** Null when nothing may be sent. */
  text: string | null
  classification: OutgoingClassification
  decision: Extract<DiscussionLedgerRecord, { kind: 'outgoing' }>['decision'] | 'aborted'
}

/** Holds a turn until it may go out. The owner always sees the exact text that would be sent. */
export async function approveOutgoing(
  run: DiscussionRun,
  args: {
    text: string
    ledger: readonly DiscussionLedgerRecord[]
    /** What the people in the chat can already read: the topic and the turns so far. */
    alreadyPublic: readonly string[]
    peerOwnerName: string
    nextPromptId: () => string
  }
): Promise<OutgoingDecision> {
  const { ledger, alreadyPublic } = args
  const ownerGuidance = privateInstructionsOf(ledger)
  let text = args.text
  let written: 'bot' | 'owner' = 'bot'
  let confirmed = true
  let note: string | null = null
  while (true) {
    const classification = classifyOutgoing({ text, ledger, alreadyPublic })
    const blocked = classification.level === 'L2'
    // Words the owner sent as the turn need no second approval, only the same hard limits.
    if (confirmed && (classification.level === 'L0' || (written === 'owner' && !blocked))) {
      return {
        text: sanitizeExternalBotReply(text, { ownerGuidance }),
        classification,
        decision: written === 'owner' ? 'edited' : 'not_needed'
      }
    }
    const disclosure = basisOf(ledger, classification)
    const basis = basisText(disclosure)
    const answer = await askOwner(run, {
      promptId: args.nextPromptId(),
      kind: 'discussion_disclosure',
      question: `Share this with ${args.peerOwnerName}'s Bot?`,
      context: [note, text, basis].filter(Boolean).join('\n\n'),
      detail: basis,
      requestText: text,
      disclosure,
      options: blocked ? [KEEP_PRIVATE_LABEL] : [SHARE_LABEL, KEEP_PRIVATE_LABEL],
      peerOwnerName: args.peerOwnerName
    })
    switch (answer.kind) {
      case 'aborted':
      case 'timed_out':
        return { text: null, classification, decision: answer.kind }
      case 'declined':
        return { text: null, classification, decision: 'kept_private' }
      case 'accepted':
        if (blocked) {
          // Approving can't lift a hard limit, so the owner is asked again for other words.
          continue
        }
        return {
          text: sanitizeExternalBotReply(text, { ownerGuidance }),
          classification,
          decision: written === 'owner' ? 'edited' : 'shared'
        }
      case 'text': {
        const label = labelIn(answer.text)
        if (label === KEEP_PRIVATE_LABEL) {
          return { text: null, classification, decision: 'kept_private' }
        }
        // A "Share" that was not on offer, "ok" or "yes" is no turn: the owner is asked again, with the
        // same text.
        if (
          label ||
          (answer.from === 'item' && wordsOf(answer.text).length < MIN_REPLACEMENT_WORDS)
        ) {
          note = NOT_SENT_NOTE
          confirmed = false
          continue
        }
        text = truncateAtSentence(answer.text, DISCUSSION_TURN_MAX_CHARS)
        written = 'owner'
        // The card showed the text as the turn; a reply on the item might still be a remark.
        confirmed = answer.from === 'card'
        note = confirmed ? null : YOUR_TEXT_NOTE
      }
    }
  }
}
