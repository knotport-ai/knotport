// A delivery: the result a bot hands its owner for acceptance (`bot item deliver`). The host writes the
// ask itself, so its two quick replies carry effects a bot cannot grant: Accept closes the item as the
// owner's acceptance, Request changes hands it back. Shared by the host, the CLI and the eval stand-in.
import {
  botItemAskOf,
  botItemIsQuickReplyText,
  botItemQuestionShape,
  type BotItemAsk,
  type BotItemOptionEffect
} from './bot-item-ask'
import type { BotItemDeliveryMaturity } from './bot-item-delivery-revision'

export const BOT_ITEM_DELIVERY_QUESTION = 'Accept this delivery?'
export const BOT_ITEM_DELIVERY_ACCEPT = 'Accept'
export const BOT_ITEM_DELIVERY_REQUEST_CHANGES = 'Request changes'
export const BOT_ITEM_LOCAL_ONLY_QUESTION =
  'This work is only on this computer. What should happen next?'
/** Carries no effect, so it answers the ask like the owner's own words: the item goes on to In progress. */
export const BOT_ITEM_DELIVERY_PUSH = 'Push and open a PR'

/** The ask a delivery posts: the summary as its context, one question, Accept and Request changes. Work that
 *  is only local also offers the push, so accepting it never reads as approving one. */
export function botItemDeliveryAsk(
  summary: string,
  question?: string,
  maturity?: BotItemDeliveryMaturity | null
): BotItemAsk {
  const localOnly = maturity === 'local-only'
  return {
    context: summary,
    intent: 'verify',
    delivery: true,
    questions: [
      {
        prompt: question ?? (localOnly ? BOT_ITEM_LOCAL_ONLY_QUESTION : BOT_ITEM_DELIVERY_QUESTION),
        options: [
          ...(localOnly
            ? [{ label: BOT_ITEM_DELIVERY_PUSH, detail: 'The bot pushes it and opens a PR.' }]
            : []),
          {
            label: BOT_ITEM_DELIVERY_ACCEPT,
            detail: localOnly
              ? 'Marks the item done. Nothing is pushed.'
              : 'Marks the item done as your acceptance.',
            effect: 'accept'
          },
          {
            label: BOT_ITEM_DELIVERY_REQUEST_CHANGES,
            detail: 'Hands it back to the bot with your notes.',
            effect: 'request_changes'
          }
        ]
      }
    ]
  }
}

/** What the owner's answer to a delivery ask does, by the quick reply it is: null for their own words,
 *  for a line that is no delivery's, and for asks a bot wrote (`bot item set --ask`). */
export function botItemAnswerEffect(
  askData: Record<string, unknown>,
  line: number | undefined,
  text: string
): BotItemOptionEffect | null {
  const ask = botItemAskOf(askData)
  if (!ask?.delivery) {
    return null
  }
  const shape = botItemQuestionShape(askData)
  const index = line ?? 0
  const decision = shape.decisions[index]
  const words = text.trim()
  const reply = decision?.replies.find((option) =>
    botItemIsQuickReplyText(shape, index, option, words)
  )
  return reply?.effect ?? null
}
