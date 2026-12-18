import { sendDecision } from './decision-writes'
import { decisionLines } from '../../../../../shared/bots/bot-decision-state'
// The desktop's pending comments on an item: sent through the bot's host, a failure as a toast.
import { useEffect, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { botRefKey, type BotRef } from '@/lib/bot-hosts'
import {
  BOTS_ITEM_COMMENT_LINE_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_PLAIN_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_QUESTION_ID_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_REQUEST_ID_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_SKILLS_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_SKIPPED_RUNTIME_CAPABILITY
} from '../../../../../shared/bot-runtime-capabilities'
import type { BotItem, BotItemEvent } from '../../../../../shared/bots/bot-items'
import {
  botItemPendingCommentText,
  createBotItemPendingCommentsHook,
  type BotItemPendingComments
} from '../../../../../shared/bots/bot-item-pending-comments'
import { botItemRefusedReplyText } from '../../../../../shared/bots/bot-item-refused-reply'
import { useTranslate } from '@/i18n/use-translate'
import { botErrorMessage } from '../bot-presentation'
import { botHostTakes } from '../bot-host-capability'
import { commentOnBotItem } from './use-bot-items'
import { returnBotItemCommentDraft } from './bot-item-comment-draft'
import { recoverBotItemLineAnswer } from '../../../../../shared/bots/bot-item-held-answers'
import {
  readNativeChatDraftCache,
  writeNativeChatDraftCache
} from '../../native-chat/drafts/native-chat-draft-views'
import { botItemClearDeliveredAnswers, botItemHeldAnswersScope } from './bot-item-held-answers'
import { rereadBotItemView } from './use-bot-item-view'

const usePendingComments = createBotItemPendingCommentsHook({ useEffect, useSyncExternalStore })

export function useBotItemPendingComments(
  bot: BotRef,
  uid: string,
  events: readonly BotItemEvent[],
  item?: BotItem
): BotItemPendingComments {
  const t = useTranslate()
  return usePendingComments(`${botRefKey(bot)}\0${uid}`, events, {
    post: async (entry) => {
      const index = entry.intent?.line?.index
      // An older host that accepts questionId can still read the canonical question → words.
      // Without even that guard, keep the answer for recovery rather than answer a newer ask.
      if (index !== undefined && (!entry.questionId || entry.questionId !== entry.intent?.askId)) {
        throw Object.assign(
          new Error(t('bots.items.ask.missingIdentity', 'Missing question identity')),
          { code: 'item_changed' }
        )
      }
      const post = () =>
        commentOnBotItem(
          bot,
          uid,
          botItemPendingCommentText(entry),
          entry.paths,
          entry.requestId ?? undefined,
          entry.questionId ?? undefined,
          entry.plain,
          entry.skills,
          entry.skipped,
          index !== undefined && botHostTakes(bot, BOTS_ITEM_COMMENT_LINE_RUNTIME_CAPABILITY)
            ? index
            : undefined
        )
      const askId = entry.intent?.askId ?? entry.origin
      if (!askId || entry.plain || !item) {
        return post()
      }
      const open = decisionLines(item)
      const lines = entry.intent?.answers.flatMap((answer, i) => (answer !== null ? [i] : [])) ?? [
        open[0] ?? 0
      ]
      return sendDecision(
        bot,
        {
          uid,
          askId,
          open,
          lines: [...lines, ...(entry.skipped ?? [])],
          words:
            entry.intent?.answers.filter(Boolean).join(' · ') || botItemPendingCommentText(entry)
        },
        post
      )
    },
    failed: (error, replaced) =>
      toast.error(
        replaced
          ? t('bots.items.ask.replaced', 'The agent asked a new question. Read it, then reply.')
          : botErrorMessage(error)
      ),
    recoverLine: (intent) => {
      const scope = botItemHeldAnswersScope(bot, uid, intent.askId)
      const next = recoverBotItemLineAnswer(readNativeChatDraftCache(scope), intent)
      if (next === null) {
        return false
      }
      writeNativeChatDraftCache(scope, next)
      return true
    },
    // An ask of several keeps its picks held for its card's recovery row; only the words they don't
    // keep go back to the box.
    returnText: (text, { intent }) => {
      const held = intent
        ? readNativeChatDraftCache(botItemHeldAnswersScope(bot, uid, intent.askId))
        : ''
      returnBotItemCommentDraft(bot, uid, botItemRefusedReplyText(intent, text, held))
    },
    // The host has a question the item's view hasn't read: the view open now (maybe not the one this
    // was sent from, after Back and the item again) reads it, so its box stops naming the old one.
    refresh: () => rereadBotItemView(bot, uid),
    // Its answers leave the ask's held picks: the host has them.
    delivered: ({ intent }) => {
      if (intent && (intent.line || intent.shape.decisions.length > 1)) {
        botItemClearDeliveredAnswers(botItemHeldAnswersScope(bot, uid, intent.askId), intent)
      }
    },
    requestIds: botHostTakes(bot, BOTS_ITEM_COMMENT_REQUEST_ID_RUNTIME_CAPABILITY),
    questionIds: botHostTakes(bot, BOTS_ITEM_COMMENT_QUESTION_ID_RUNTIME_CAPABILITY),
    plain: botHostTakes(bot, BOTS_ITEM_COMMENT_PLAIN_RUNTIME_CAPABILITY),
    skills: botHostTakes(bot, BOTS_ITEM_COMMENT_SKILLS_RUNTIME_CAPABILITY),
    skipped: botHostTakes(bot, BOTS_ITEM_COMMENT_SKIPPED_RUNTIME_CAPABILITY)
  })
}
