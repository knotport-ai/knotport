import type { AgentSessionQueuedMessageWaitReason } from '../requests/agent-session-queued-message-wire'
import type { QueuedMessageCard } from './structured-agent-session-queued-cards'

/** Whether pressing Send on a queued card delivers it now, only asks for it to go once the agent
 *  can take it, or does nothing until what holds it is settled. */
export type QueuedMessageSendAvailability = 'now' | 'when-ready' | 'blocked'

export function queuedMessageSendAvailability(
  card: Pick<QueuedMessageCard, 'waitsForAgent' | 'sendWhenReady'>
): QueuedMessageSendAvailability {
  if (!card.waitsForAgent) {
    return 'now'
  }
  return card.sendWhenReady ? 'when-ready' : 'blocked'
}

type Translate = (key: string, fallback: string) => string

/** Why Send is off for this card. It never promises a delivery: a held card still needs its Send. */
export function queuedMessageWaitText(
  card: Pick<QueuedMessageCard, 'waitReason' | 'command'>,
  t: Translate
): string {
  if (card.command && card.waitReason !== 'prompt' && card.waitReason !== 'editing') {
    return t('queuedMessageWait.idleOnly', 'A command can only be sent once the agent is done')
  }
  const texts: Record<AgentSessionQueuedMessageWaitReason, string> = {
    starting: t('queuedMessageWait.starting', "The agent isn't ready yet"),
    options: t('queuedMessageWait.options', 'The current turn uses different settings'),
    agent: t('queuedMessageWait.agent', 'This message is for another agent'),
    prompt: t('queuedMessageWait.prompt', 'Answer the pending request first'),
    editing: t('queuedMessageWait.editing', 'Finish editing the queued message first'),
    stopping: t('queuedMessageWait.stopping', 'Wait for the agent to stop'),
    command: t('queuedMessageWait.command', 'Wait for the running command to finish'),
    permission: t(
      'queuedMessageWait.permission',
      'The current turn uses a different permission mode'
    ),
    switching: t('queuedMessageWait.switching', 'Wait for the agent switch to finish'),
    turn: t('queuedMessageWait.turn', "The current turn can't take this message")
  }
  // Older hosts name no reason, and newer ones may name one this build does not know.
  const text: string | undefined = card.waitReason && texts[card.waitReason]
  return text ?? t('queuedMessageWait.unknown', "The agent can't take this message yet")
}
