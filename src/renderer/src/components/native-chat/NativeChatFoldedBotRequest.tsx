import { useEffect, useEffectEvent } from 'react'
import { useBots } from '@/lib/bot-catalog'
import type { Bot } from '../../../../shared/bot-types'
import type { BotRequestCard } from '../../../../shared/bots/bot-request-card'
import {
  botRequestReplyShown,
  useBotRequestReading,
  useClientAskReading,
  useHasListeningReceipt
} from './use-bot-request-reading'

type FoldedRequest = {
  card: BotRequestCard
  sentAt: number | null
  /** An answer landed, and only its card shows it. */
  onAnswered: () => void
}

/** Tells of each reply that opens its card and that no card has shown yet. */
function useAnswerLanding(
  messageId: string | undefined,
  reply: number,
  landed: boolean,
  onAnswered: () => void
): void {
  const tell = useEffectEvent(onAnswered)
  useEffect(() => {
    if (landed && messageId !== undefined && !botRequestReplyShown(messageId, reply)) {
      tell()
    }
  }, [landed, messageId, reply])
}

function FoldedKnownRequest({ bot, card, sentAt, onAnswered }: FoldedRequest & { bot: Bot }): null {
  const { reading } = useBotRequestReading(bot, card.messageId, sentAt)
  const hasListeningReceipt = useHasListeningReceipt(card.messageId)
  useAnswerLanding(card.messageId, reading.reply, reading.opens && !hasListeningReceipt, onAnswered)
  return null
}

function FoldedClientAsk({ card, sentAt, onAnswered }: FoldedRequest): null {
  const { opens, reply } = useClientAskReading(card.messageId, sentAt)
  useAnswerLanding(card.messageId, reply, opens, onAnswered)
  return null
}

/** Follows a sent request among folded updates, which draw no card for it while closed or, in a long run,
 *  scrolled away. The card takes in the mail its answer comes by, so without this the answer would show
 *  nowhere. */
export function NativeChatFoldedBotRequest(request: FoldedRequest): React.JSX.Element | null {
  const { card } = request
  const bot = useBots().find((entry) => entry.id === card.toBotId)
  if (card.client) {
    return <FoldedClientAsk {...request} />
  }
  return bot ? <FoldedKnownRequest {...request} bot={bot} /> : null
}
