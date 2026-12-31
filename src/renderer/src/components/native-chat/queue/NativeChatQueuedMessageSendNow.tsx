import { CircleStop, CornerDownRight, Send } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { QueuedMessageCard } from '../../../../../shared/agent-session/view/structured-agent-session-queued-cards'
import {
  queuedMessageSendAvailability,
  queuedMessageWaitText
} from '../../../../../shared/agent-session/view/queued-message-send-availability'
import {
  queuedMessageCardSendNowAction,
  type QueuedMessageSendNowAction
} from '../../../../../shared/agent-session/view/queued-message-send-now-action'

/** Steer's, Interrupt's or Send's label and tooltip (`queuedMessageCardSendNowAction`); while Send is
 *  off, the tooltip says what it waits for. */
export function queuedMessageCardSendNow(
  card: Pick<
    QueuedMessageCard,
    'hold' | 'command' | 'waitsForAgent' | 'waitReason' | 'sendWhenReady'
  >,
  agentWorking: boolean,
  steerInterrupts: boolean,
  t: Translate = translate
): {
  /** Picks the glyph: Steer's ↳, Interrupt's stop, or Send's paper plane. */
  action: QueuedMessageSendNowAction
  label: string
  hint: string
} {
  const action = queuedMessageCardSendNowAction(card, agentWorking, steerInterrupts)
  const availability = queuedMessageSendAvailability(card)
  if (availability === 'when-ready') {
    return {
      action,
      label: t('components.native-chat.queuedMessages.sendWhenReady', 'Send when ready'),
      hint: t(
        'components.native-chat.queuedMessages.sendWhenReadyHint',
        'Sends as soon as the agent can take it'
      )
    }
  }
  if (availability === 'blocked') {
    return {
      action,
      label: t('components.native-chat.queuedMessages.send', 'Send'),
      hint: queuedMessageWaitText(card, t)
    }
  }
  if (action === 'send') {
    return {
      action,
      label: t('components.native-chat.queuedMessages.send', 'Send'),
      hint: t('components.native-chat.queuedMessages.sendHint', 'Send this message now')
    }
  }
  if (action === 'interrupt') {
    return {
      action,
      label: t('components.native-chat.queuedMessages.interrupt', 'Interrupt & send'),
      hint: t(
        'components.native-chat.queuedMessages.interruptHint',
        "Stop the agent's current turn and send this message now"
      )
    }
  }
  return {
    action,
    label: t('components.native-chat.queuedMessages.steer', 'Steer'),
    hint: t(
      'components.native-chat.queuedMessages.steerHint',
      'Send now, while the agent keeps working'
    )
  }
}

/** The send-now glyph for `queuedMessageCardSendNow`'s action. */
export function QueuedMessageSendNowIcon({
  action,
  className
}: {
  action: QueuedMessageSendNowAction
  className: string
}): React.JSX.Element {
  return action === 'steer' ? (
    <CornerDownRight className={className} />
  ) : action === 'interrupt' ? (
    <CircleStop className={className} />
  ) : (
    <Send className={className} />
  )
}
