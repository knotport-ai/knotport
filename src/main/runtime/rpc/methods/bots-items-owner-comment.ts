import type { z } from 'zod'
import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../../../shared/agent-session/agent-session-attachments'
import { botItemEventId, parseBotItemEventId } from '../../../../shared/bots/bot-items'
import { BotItemsOwnerComment } from '../../../../shared/rpc-contract/bots-items-params'
import { admitBotItemCommentAttachments } from '../../../bots/bot-item-comment-attachments'
import { rememberAdmittedCommentClaim } from '../../../bots/bot-item-comment-admitted-claims'
import { dismissBotItemQuestionNotice } from '../../../bots/bot-item-question-notice'
import type { BotItemOwnerActor } from '../../../bots/bot-items-input'
import type { BotItemsRemote } from '../../../bots/bot-items-ops'
import type { BotItemRecord } from '../../../bots/bot-items-schema'
import { botMailSession } from '../../../bots/bot-mail-chat'
import {
  getAgentSessionAttachmentClaimer,
  getAgentSessionAttachmentStore
} from '../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { defineMethod, type RpcContext } from '../core'
import { SHARE_BY_BOT } from '../../../../shared/bots/bot-share-rpc-methods'
import { assertItemsOfBot, ownerActor } from './bots-items-owner-person'
import { saysYes, yesOnItem, type YesOutcome } from './bots-items-proposal-yes'
import { resolveItem } from './bots-items-write-support'
import { peopleItemsAccess } from './bots-items-people'

export const BOT_ITEM_OWNER_COMMENT_METHOD = defineMethod({
  name: 'bots.items.owner.comment',
  permission: 'workspace',
  share: SHARE_BY_BOT,
  params: BotItemsOwnerComment,
  handler: async (params, context) => {
    const actor = ownerActor(context)
    const { botItems } = context.runtime
    const people =
      params.peopleScope && peopleItemsAccess(context, params.peopleScope, params.botId)
    const store = people?.store ?? botItems.store()
    const item = await resolveItem(store, params.item)
    assertItemsOfBot(params.botId, [item])
    const { eventId, why } = await postOwnerComment(
      store,
      item,
      params,
      context,
      actor,
      people ? people.assertCurrent : null
    )
    if (why) {
      // Their words stay on the item, which still asks; nothing was started and no bot is told.
      botItems.changed([item])
      throw why
    }
    if (people) {
      people.changed([item])
      people.assertCurrent()
      return { eventId: eventId === null ? null : botItemEventId(eventId) }
    }
    if (!params.plain) {
      dismissBotItemQuestionNotice(item.uid, params.questionId, (notificationId) =>
        context.runtime.dismissMobileNotification?.(notificationId)
      )
    }
    const { handling } = botItems
    if (eventId !== null && handling) {
      // Its mail wakes the bot: the item shows the bot on it from this answer on, not once the mail lands.
      const written = (await store.get(item.uid)) ?? item
      const bot = context.runtime.bots.list().find((entry) => entry.id === written.ownerBotId)
      handling.expect(written, eventId, bot)
    }
    botItems.changed([item])
    // The comment is stored and its mail owed: the reply never waits on the chat taking it.
    void botItems
      .sendOwedMail()
      .catch((error: unknown) => console.warn('[bots] items: mailing a comment failed', error))
    return { eventId: eventId === null ? null : botItemEventId(eventId) }
  }
})

async function postOwnerComment(
  store: BotItemsRemote,
  item: BotItemRecord,
  params: z.output<typeof BotItemsOwnerComment>,
  context: RpcContext,
  actor: BotItemOwnerActor,
  /** Set for an item of other people's, which no goal asks on. */
  assertCurrent: (() => void) | null
): Promise<YesOutcome> {
  const { runtime, caller, gatewayCommand } = context
  const hasAttachments =
    params.images?.length || params.text.includes(AGENT_SESSION_ATTACHMENTS_DIR_NAME)
  const requestId = params.requestId
  const posted = () => (requestId ? store.ownerCommentByRequest(item.uid, requestId) : null)
  // A reply may have committed before the response was lost. Its uploads need not still exist.
  const replay = hasAttachments ? await posted() : null
  if (replay !== null) {
    return { eventId: replay }
  }
  if (hasAttachments) {
    await runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
  }
  const attached = await admitBotItemCommentAttachments(
    {
      store: getAgentSessionAttachmentStore(),
      local: caller?.kind === 'desktop',
      claim: getAgentSessionAttachmentClaimer(),
      chat: async () => {
        const bot = runtime.bots.list().find((entry) => entry.id === item.ownerBotId)
        return bot
          ? { sessionId: await botMailSession(runtime, bot, item.chatId), title: null }
          : null
      }
    },
    params.text,
    params.images ?? []
  ).catch(async (error: unknown) => {
    // A concurrent retry can have committed while admission was in flight.
    const prior = await posted()
    if (prior === null) {
      throw error
    }
    return prior
  })
  if (typeof attached === 'number') {
    return { eventId: attached }
  }
  assertCurrent?.()
  gatewayCommand?.beforeEffect()
  const { text, images } = attached
  const questionEventId =
    params.questionId === undefined ? undefined : (parseBotItemEventId(params.questionId) ?? -1)
  const { skills, skipped, questionLine } = params
  const yes =
    assertCurrent === null && params.plain !== true && saysYes(text)
      ? await yesOnItem(runtime, item.uid, {
          text,
          by: actor,
          images,
          requestId,
          questionEventId,
          questionLine,
          skills,
          skipped,
          confirmBeside: params.confirmBeside
        })
      : null
  const outcome =
    yes ??
    (await store.ownerComment(
      item.uid,
      text,
      actor,
      images,
      undefined,
      requestId,
      questionEventId,
      params.plain === true,
      skills,
      skipped,
      questionLine
    ))
  if (attached.claimed && outcome.eventId !== null) {
    rememberAdmittedCommentClaim(store, outcome.eventId, attached.claimed)
  }
  return outcome
}
