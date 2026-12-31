import { queuedMessageCardSendNowAction } from '../../../../../../src/shared/agent-session/view/queued-message-send-now-action'
import {
  queuedMessageSendAvailability,
  queuedMessageWaitText
} from '../../../../../../src/shared/agent-session/view/queued-message-send-availability'
import type { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import type { MobileQueuedMessageCard } from './mobile-structured-queued-message-cards'

/** A card's Send as its row and its menu both show it: same words, same reason when it is off. */
export function mobileQueuedMessageSendControl(
  card: MobileQueuedMessageCard,
  turn: { agentWorking: boolean; steerInterrupts: boolean; steerHeld: boolean },
  t: ReturnType<typeof useMobileTranslation>
): {
  action: ReturnType<typeof queuedMessageCardSendNowAction>
  label: string
  /** Sending cancels the turn, waits for the agent, or is off: the menu says so under the label. */
  notice?: string
  off: boolean
} {
  // A card that needs attention offers its retry unless sending now would cancel the running turn.
  const action = queuedMessageCardSendNowAction(
    card,
    turn.agentWorking && (turn.steerInterrupts || !card.needsAttention),
    turn.steerInterrupts
  )
  const sendNow = t('session.queuedMessageCardRow.sendNow', 'Send now')
  const availability = queuedMessageSendAvailability(card)
  if (availability === 'blocked') {
    // A card waiting on this phone states its own hold; the host names every other one.
    const own = card.waitReason === undefined ? card.caption : null
    return { action, label: sendNow, notice: own ?? queuedMessageWaitText(card, t), off: true }
  }
  if (turn.steerHeld) {
    const notice = queuedMessageWaitText({ waitReason: 'stopping' }, t)
    return { action, label: sendNow, notice, off: true }
  }
  if (availability === 'when-ready') {
    return {
      action,
      label: t('session.queuedMessageCardRow.sendWhenReady', 'Send when ready'),
      notice: t(
        'session.queuedMessageCardRow.sendWhenReadyHint',
        'Sends as soon as the agent can take it'
      ),
      off: false
    }
  }
  return action === 'interrupt'
    ? {
        action,
        label: t('session.queuedMessageCardRow.interrupt', 'Interrupt & send'),
        notice: t(
          'session.queuedMessageCardRow.interruptHint',
          "Stop the agent's current turn and send this message now"
        ),
        off: false
      }
    : { action, label: sendNow, off: false }
}
