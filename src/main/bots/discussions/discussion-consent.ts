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

/** The owner agrees to a discussion once: the invitee's owner before its first turn, the initiator's by
 *  opening it. Without that record on this computer, any turn asks. */
export async function ensureConsent(
  run: DiscussionRun,
  transcript: DiscussionTranscript,
  ledger: TurnLedger
): Promise<'given' | 'declined' | 'aborted'> {
  if (ledger.records.some((record) => record.kind === 'consent')) {
    return 'given'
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
      question: `Let your bot discuss "${topic}" with ${transcript.peerOwnerName}'s Bot?`
    })
  )
  if (gate.outcome === 'aborted' || gate.outcome === 'declined') {
    return gate.outcome
  }
  const guidance = gate.outcome === 'approved' ? gate.guidance : undefined
  await ledger.add({ kind: 'consent', ...(guidance ? { guidance } : {}) })
  return 'given'
}
