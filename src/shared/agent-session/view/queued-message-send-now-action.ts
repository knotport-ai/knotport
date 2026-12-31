import {
  queuedMessageCardSteers,
  type QueuedMessageCard
} from './structured-agent-session-queued-cards'

export type QueuedMessageSendNowAction = 'steer' | 'interrupt' | 'send'

/** Steer a running turn, interrupt it where the agent takes no mid-turn message, or send. */
export function queuedMessageCardSendNowAction(
  card: Pick<QueuedMessageCard, 'hold' | 'command' | 'waitsForAgent'>,
  agentWorking: boolean,
  steerInterrupts: boolean
): QueuedMessageSendNowAction {
  // Commands never reach a running turn; held cards still do, since Send overrides their hold.
  // A card the turn can't take right now neither joins nor interrupts it.
  if (!agentWorking || card.command || card.waitsForAgent) {
    return 'send'
  }
  if (steerInterrupts) {
    return 'interrupt'
  }
  return queuedMessageCardSteers(card) ? 'steer' : 'send'
}
