// Whether this bot's owner agreed to the discussion a run belongs to.
import { gateClaimedBotTurn } from '../shared-groups/non-owner-pre-execution-gate'
import { whileOwnerDecides } from './discussion-owner-decision'
import type { DiscussionRun, DiscussionTranscript } from './discussion-ports'
import type { TurnLedger } from './discussion-turn-ledger'

const QUESTION_TOPIC_MAX = 100

function shortTopic(topic: string): string {
  const line = topic.replace(/\s+/g, ' ').trim()
  return line.length > QUESTION_TOPIC_MAX ? `${line.slice(0, QUESTION_TOPIC_MAX - 1)}…` : line
}

function isInitiatorOfExchange({ discussion }: DiscussionRun): boolean {
  return (discussion.revision ?? 1) >= 2 && discussion.role === 'initiator'
}

/** The owner agrees to a discussion once: the invitee's owner before its first turn, the initiator's by
 *  opening it. Without that record, only the invitee's owner is asked. */
export async function ensureConsent(
  run: DiscussionRun,
  transcript: DiscussionTranscript,
  ledger: TurnLedger
): Promise<'given' | 'declined' | 'aborted'> {
  if (ledger.records.some((record) => record.kind === 'consent')) {
    return 'given'
  }
  // The initiator's owner consented by starting it, which the server recorded: they are never asked.
  if (run.discussion.initiator_consented === true || isInitiatorOfExchange(run)) {
    await ledger.add({ kind: 'consent' })
    return 'given'
  }
  // An owner who chose to be asked less for this pair already agreed to its discussions. Anything that
  // can't be read asks.
  if ((run.discussion.revision ?? 1) >= 2) {
    const tier = await run.port
      .signoffTier({
        botId: run.claimed.bot_id,
        peerAccountId: run.claimed.requester_account_id,
        conversationId: run.claimed.conversation_id
      })
      .catch(() => null)
    if (tier === 'ask_on_key_actions' || tier === 'full_access') {
      await ledger.add({ kind: 'consent' })
      return 'given'
    }
  }
  const topic = shortTopic(run.discussion.topic ?? transcript.opening)
  const gate = await whileOwnerDecides(run.discussion.delegation_id, run.claimed.bot_id, () =>
    gateClaimedBotTurn({
      bot: run.bot,
      claimed: run.claimed,
      context: run.context,
      deps: run.deps,
      projector: run.projector,
      sessionId: run.sessionId,
      policy: run.policy,
      heartbeat: run.heartbeat,
      signal: run.active.controller.signal,
      ensureRunItem: run.ensureRunItem,
      getItemUid: () => run.active.itemUid,
      question: `Discussion from ${transcript.peerOwnerName}'s ${transcript.peerBotName}: ${topic}`,
      discussion: { id: run.discussion.delegation_id, topic, role: 'invitee' }
    })
  )
  if (gate.outcome === 'aborted' || gate.outcome === 'declined') {
    return gate.outcome
  }
  const guidance = gate.outcome === 'approved' ? gate.guidance : undefined
  await ledger.add({ kind: 'consent', ...(guidance ? { guidance } : {}) })
  return 'given'
}
