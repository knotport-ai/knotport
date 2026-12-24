// One turn of a revision 2 discussion inside one leased run. The initiator's bot speaks first and its owner
// is never asked: starting the discussion was their consent. Questions, the exact draft and sign-off are the
// server's to gate, so the turn only reports them, and waits here for none of them.
import { resolveDeliverableBotReply } from '../../../shared/bot-quiet-result'
import { DISCUSSION_FINAL_DRAFT_MAX_BYTES } from '../../../shared/conversations/discussion-records'
import { sanitizeExternalBotReply } from '../shared-groups/outbound-reply-sanitizer'
import { acceptRunDelegation } from '../shared-groups/shared-group-bot-delegation-lifecycle'
import { publishClaimedBotReply } from '../shared-groups/shared-group-bot-reply-publication'
import { ensureConsent } from './discussion-consent'
import { truncateAtSentence } from './discussion-directive'
import { classifyOutgoing, privateInstructionsOf } from './discussion-disclosure'
import { createEnvoy } from './discussion-envoy'
import {
  exchangeTexts,
  parseDiscussionExchange,
  type DiscussionExchange,
  type DiscussionKeyAction
} from './discussion-exchange-directive'
import {
  buildDiscussionExchangePrompt,
  DISCUSSION_EXCHANGE_NOTES
} from './discussion-exchange-prompt'
import type { DiscussionRun, DiscussionTranscript } from './discussion-ports'
import { settleDeclinedDiscussionRun, settleQuietDiscussionRun } from './discussion-settlement'
import type { TurnLedger } from './discussion-turn-ledger'
import { newGuidancePrompt } from './discussion-turn-prompt'

/** One answer, a few corrections, and words of people that arrive meanwhile. */
const MAX_PROMPTS_PER_TURN = 6
const MAX_STEERED_REWRITES = 2
/** A turn is prose for people to read along; only the final draft may be a whole document. */
const TURN_BODY_MAX_CHARS = 4_000

export function isExchangeDiscussion({ discussion }: Pick<DiscussionRun, 'discussion'>): boolean {
  return (discussion.revision ?? 1) >= 2
}

/** Only what the server would apply: open questions of the other bot that wait for this one, each once. */
function applicable(run: DiscussionRun, exchange: DiscussionExchange) {
  const own = run.claimed.bot_id
  const mine = new Set(
    (run.discussion.questions ?? [])
      .filter(
        (entry) =>
          entry.status !== 'answered' &&
          entry.addressed_to === 'bot' &&
          entry.asked_by_bot_id !== own
      )
      .map(({ id }) => id)
  )
  const answer = exchange.answer.filter(({ id }) => mine.delete(id))
  const escalate = exchange.escalate.filter((id) => mine.delete(id))
  return { ask: exchange.ask, answer, escalate }
}

/** Questions that would still stand open after this turn, which keep any draft from being final. */
function stillOpen(
  run: DiscussionRun,
  operations: ReturnType<typeof applicable>
): { ids: string[]; any: boolean } {
  const answered = new Set(operations.answer.map(({ id }) => id))
  const ids = (run.discussion.questions ?? [])
    .filter(({ id, status }) => status !== 'answered' && !answered.has(id))
    .map(({ id }) => id)
  return { ids, any: ids.length > 0 || operations.ask.length > 0 }
}

/** What the draft itself shows, whatever the bot says of it: an unmarked price must still ask. */
function keyActionsOf(exchange: DiscussionExchange, draft: string): DiscussionKeyAction[] {
  const { reasons } = classifyOutgoing({ text: draft, ledger: [] })
  return [
    ...new Set<DiscussionKeyAction>([
      ...exchange.keyActions,
      ...(reasons.includes('amount') || reasons.includes('money_percentage')
        ? (['money'] as const)
        : []),
      ...(reasons.includes('schedule') ? (['schedule'] as const) : [])
    ])
  ]
}

export async function runDiscussionExchange(
  run: DiscussionRun,
  transcript: DiscussionTranscript,
  ledger: TurnLedger
): Promise<void> {
  const { claimed, deps, discussion, heartbeat, isActive, policy } = run
  const consent = await ensureConsent(run, transcript, ledger)
  if (consent === 'aborted' || !isActive()) {
    return
  }
  if (consent === 'declined') {
    await settleDeclinedDiscussionRun(run)
    return
  }
  if (discussion.role !== 'initiator') {
    await acceptRunDelegation({ delegations: deps.delegations }, discussion.delegation_id)
  }

  const consents = ledger.records.filter((record) => record.kind === 'consent')
  const ownerGuidance = privateInstructionsOf(ledger.records)
  const heard = new Set<string>()
  const newGuidance = () => {
    const fresh = run.steering().filter(({ message_id: id }) => !heard.has(id))
    fresh.forEach(({ message_id: id }) => heard.add(id))
    return fresh
  }
  const prompt = createEnvoy(
    run,
    buildDiscussionExchangePrompt({
      discussion,
      steering: newGuidance(),
      transcript,
      policy,
      ownBotId: claimed.bot_id,
      brief: consents.find(({ brief }) => brief)?.brief ?? null,
      ownerGuidance: consents.find(({ guidance }) => guidance)?.guidance ?? null
    })
  )
  let note: string | undefined
  let rewrites = 0
  let gated = false

  for (let step = 0; step < MAX_PROMPTS_PER_TURN; step += 1) {
    heartbeat.pushLabel('Writing a reply')
    const exchange = parseDiscussionExchange(resolveDeliverableBotReply(await prompt(note)) ?? '')
    if (!isActive()) {
      return
    }
    if (!exchange) {
      note = DISCUSSION_EXCHANGE_NOTES.format
      continue
    }
    // Checked before anything else is decided: whatever the owner's tier, such words never leave.
    const blocked = exchangeTexts(exchange).some(
      (text) => classifyOutgoing({ text, ledger: ledger.records }).level === 'L2'
    )
    if (blocked) {
      note = DISCUSSION_EXCHANGE_NOTES.sensitive
      continue
    }
    if (rewrites < MAX_STEERED_REWRITES) {
      const guidance = newGuidance()
      if (guidance.length > 0) {
        rewrites += 1
        note = newGuidancePrompt(guidance, policy)
        continue
      }
    }
    const operations = applicable(run, exchange)
    const open = stillOpen(run, operations)
    // Turn 1 is a proposal nobody has answered yet, so it can't be what both sides agreed on.
    let draft = discussion.turn_index > 1 ? exchange.finalDraft : null
    if (draft !== null && open.any) {
      if (!gated && open.ids.length > 0) {
        gated = true
        note = DISCUSSION_EXCHANGE_NOTES.openQuestions(open.ids)
        continue
      }
      draft = null
    }
    if (draft !== null && Buffer.byteLength(draft, 'utf8') > DISCUSSION_FINAL_DRAFT_MAX_BYTES) {
      // Never cut: the owners sign the exact words, so a draft that does not fit is written again.
      note = DISCUSSION_EXCHANGE_NOTES.draftTooLong
      continue
    }
    const clean = (text: string) => sanitizeExternalBotReply(text, { ownerGuidance })
    const keyActions = draft === null ? [] : keyActionsOf(exchange, draft)
    const asks = operations.ask.length + operations.answer.length + operations.escalate.length > 0
    await ledger.add({
      kind: 'outgoing',
      turnIndex: discussion.turn_index,
      level: 'L0',
      reasons: keyActions,
      decision: 'not_needed',
      characters: exchange.body.length
    })
    await publishClaimedBotReply({
      deps,
      claimed,
      cleanReply: truncateAtSentence(clean(exchange.body), TURN_BODY_MAX_CHARS),
      replyMetadata: {
        answers_message_id: claimed.trigger_message_id,
        ...(exchange.summary ? { discussion_summary: exchange.summary } : {}),
        ...(asks ? { discussion_questions: operations } : {}),
        ...(draft !== null
          ? {
              discussion_final: true,
              discussion_final_draft: draft.trim(),
              ...(keyActions.length > 0
                ? { discussion_has_key_actions: true, discussion_key_actions: keyActions }
                : {})
            }
          : {})
      },
      signal: run.active.controller.signal,
      canPublish: isActive
    })
    return
  }
  // Nothing it wrote may be sent; the server marks the turn as missing and the owners can go on.
  await settleQuietDiscussionRun(run)
}
