// One turn of a bounded discussion between two people's bots, inside one leased run. The envoy is a
// confined session that only writes text; the host proxies every private question it has, holds what
// comes back for the owner, and never settles the delegation until the discussion concludes.
import { resolveDeliverableBotReply } from '../../../shared/bot-quiet-result'
import { DISCUSSION_TURN_MAX_CHARS } from '../../../shared/conversations/discussion'
import {
  assertConfinedBotAgentSupported,
  sharedTurnModelPlan
} from '../shared-groups/non-owner-confinement-enforcement'
import { isConfinedTurnPolicy } from '../shared-groups/non-owner-tool-policy'
import { publishClaimedBotReply } from '../shared-groups/shared-group-bot-reply-publication'
import { acceptRunDelegation } from '../shared-groups/shared-group-bot-delegation-lifecycle'
import { ensureConsent } from './discussion-consent'
import { runConsultStep } from './discussion-consult-step'
import { createEnvoy } from './discussion-envoy'
import { openLedger } from './discussion-turn-ledger'
import { isPrivatelyInformed, namesCommitment } from './discussion-disclosure'
import {
  DISCUSSION_CONCLUSION_MAX_CHARS,
  discussionPlainText,
  parseDiscussionDirective,
  truncateAtSentence
} from './discussion-directive'
import type { DiscussionRun } from './discussion-ports'
import { approveOutgoing, askOwnerQuestion } from './discussion-owner-decision'
import {
  buildDiscussionTurnPrompt,
  DISCUSSION_CONSULTS_PER_DISCUSSION,
  DISCUSSION_CONSULTS_PER_TURN,
  DISCUSSION_HOST_NOTES,
  newGuidancePrompt,
  ownerAnswerPrompt
} from './discussion-turn-prompt'
import {
  concludeDiscussion,
  settleDeclinedDiscussionRun,
  settleQuietDiscussionRun
} from './discussion-settlement'

/** Bounds one run whatever the envoy answers: its reply, 2 consults, 1 question, 2 rewrites, and a few
 *  retries. */
const MAX_PROMPTS_PER_TURN = 12
/** How often guidance that arrives mid-turn may send a written reply back; the next turn has it anyway. */
const MAX_STEERED_REWRITES = 2

export async function runDiscussionTurn(run: DiscussionRun): Promise<void> {
  const { claimed, deps, discussion, heartbeat, isActive, policy } = run
  // The peer's words drive this turn, so it runs confined or not at all, whatever the identity says.
  if (policy.isOwnerRequest || !isConfinedTurnPolicy(policy) || !policy.confined) {
    throw new Error('Refused an unconfined discussion turn.')
  }
  if (policy.discussionId !== discussion.delegation_id) {
    throw new Error('Refused a discussion turn without a session of its own.')
  }
  // Before anyone is asked anything: an agent that keeps its own web access could carry a private answer
  // out past the owner's approval, so it never gets one.
  const plan = sharedTurnModelPlan(
    run.bot,
    policy,
    claimed.conversation_id,
    deps.resolveModelPolicy
  )
  assertConfinedBotAgentSupported(plan.primary.agent, policy)
  heartbeat.pushLabel('Reading the discussion')
  const transcript = await run.port.readTranscript(claimed)
  const ledger = await openLedger(run)
  if (!isActive()) {
    return
  }
  const consent = await ensureConsent(run, transcript, ledger)
  if (consent === 'aborted' || !isActive()) {
    return
  }
  if (consent === 'declined') {
    await settleDeclinedDiscussionRun(run)
    return
  }
  if (discussion.role !== 'initiator' && discussion.turn_index === 1) {
    // Already accepted when this turn is a retry, and the server decides whether the turn may be sent.
    await acceptRunDelegation({ delegations: deps.delegations }, discussion.delegation_id)
  }

  const consents = ledger.records.filter((record) => record.kind === 'consent')
  const heardGuidance = new Set<string>()
  const newGuidance = () => {
    const fresh = run.steering().filter(({ message_id: id }) => !heardGuidance.has(id))
    fresh.forEach(({ message_id: id }) => heardGuidance.add(id))
    return fresh
  }
  const prompt = createEnvoy(
    run,
    buildDiscussionTurnPrompt({
      discussion,
      steering: newGuidance(),
      transcript,
      policy,
      specialists: run.port.specialists(claimed.bot_id),
      brief: consents.find(({ brief }) => brief)?.brief ?? null,
      ownerGuidance: consents.find(({ guidance }) => guidance)?.guidance ?? null
    })
  )
  let nextNote: string | undefined
  let consults = 0
  let asked = false
  let reminded = false
  let refused = false
  let approvals = 0
  let rewrites = 0

  for (let step = 0; step < MAX_PROMPTS_PER_TURN; step += 1) {
    heartbeat.pushLabel('Writing a reply')
    const response = resolveDeliverableBotReply(await prompt(nextNote)) ?? ''
    if (!isActive()) {
      return
    }
    let directive = parseDiscussionDirective(response)
    if (directive.kind === 'invalid') {
      const text = discussionPlainText(response)
      // Free text may be the envoy thinking aloud about a private answer, so it only passes for a reply
      // while there is none.
      const holdsPrivate =
        isPrivatelyInformed(ledger.records) ||
        ledger.records.some((record) => record.kind === 'consult')
      if (!holdsPrivate && text) {
        directive = { kind: 'reply', text, final: false, needsApproval: false }
      } else if (reminded) {
        break
      } else {
        reminded = true
        nextNote = DISCUSSION_HOST_NOTES.format
        continue
      }
    }
    if (directive.kind === 'consult') {
      const before = ledger.records.filter((record) => record.kind === 'consult').length
      if (
        consults >= DISCUSSION_CONSULTS_PER_TURN ||
        before >= DISCUSSION_CONSULTS_PER_DISCUSSION
      ) {
        nextNote = DISCUSSION_HOST_NOTES.consultLimit
        continue
      }
      consults += 1
      nextNote = await runConsultStep(run, ledger, directive)
      if (!isActive()) {
        return
      }
      continue
    }
    if (directive.kind === 'ask_owner') {
      if (asked) {
        nextNote = DISCUSSION_HOST_NOTES.askLimit
        continue
      }
      asked = true
      const answer = await askOwnerQuestion(run, {
        question: directive.question,
        peerOwnerName: transcript.peerOwnerName
      })
      if (answer.kind === 'aborted' || !isActive()) {
        return
      }
      if (answer.kind === 'timed_out') {
        await run.port.cancelRun(claimed.run_id)
        return
      }
      if (answer.kind === 'text') {
        await ledger.add({
          kind: 'owner_answer',
          turnIndex: discussion.turn_index,
          question: directive.question,
          answer: answer.text
        })
        nextNote = ownerAnswerPrompt(answer.text)
      } else {
        nextNote = DISCUSSION_HOST_NOTES.ownerSilent
      }
      continue
    }

    if (rewrites < MAX_STEERED_REWRITES) {
      const guidance = newGuidance()
      if (guidance.length > 0) {
        rewrites += 1
        nextNote = newGuidancePrompt(guidance, policy)
        continue
      }
    }

    // The first turn opens the discussion, so it can't also be what both agreed on.
    let final = directive.final && discussion.turn_index > 1
    const outgoing = await approveOutgoing(run, {
      text: truncateAtSentence(
        directive.text,
        final ? DISCUSSION_CONCLUSION_MAX_CHARS : DISCUSSION_TURN_MAX_CHARS
      ),
      ledger: ledger.records,
      peerOwnerName: transcript.peerOwnerName,
      nextPromptId: () => `disclose:${claimed.run_id}:${(approvals += 1)}`
    })
    if (outgoing.decision === 'aborted' || !isActive()) {
      return
    }
    await ledger.add({
      kind: 'outgoing',
      turnIndex: discussion.turn_index,
      level: outgoing.classification.level,
      reasons: outgoing.classification.reasons,
      decision: outgoing.decision,
      characters: outgoing.text?.length ?? 0
    })
    if (outgoing.decision === 'timed_out') {
      await run.port.cancelRun(claimed.run_id)
      return
    }
    let text = outgoing.text
    if (!text) {
      if (!refused) {
        refused = true
        nextNote = DISCUSSION_HOST_NOTES.keptPrivate
        continue
      }
      const owner = transcript.ownerName ?? 'my owner'
      text = `I can't share the details behind this yet. I'll check with ${owner}.`
      final = false
    }
    // Both owners approve a commitment before it closes the discussion; the bot's word is not the only one.
    const needsApproval =
      final && (directive.needsApproval || namesCommitment(outgoing.classification))
    heartbeat.pushLabel('Writing a reply')
    const sent = await publishClaimedBotReply({
      deps,
      claimed,
      cleanReply: text,
      replyMetadata: {
        answers_message_id: claimed.trigger_message_id,
        ...(final ? { discussion_final: true } : {}),
        ...(needsApproval ? { discussion_needs_approval: true } : {})
      },
      signal: run.active.controller.signal,
      canPublish: isActive
    })
    if (sent && final && !needsApproval) {
      await concludeDiscussion(run, text)
    }
    return
  }
  await settleQuietDiscussionRun(run)
}
