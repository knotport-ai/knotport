// The owner dismisses what items ask: deliveries close without their acceptance, questions end unanswered.
// Unlike the panel's other moves it never sends the owed mail, so it starts no bot turn: the chat shows a
// passive note, and the bot reads the outcome at its next own turn.
import { botItemEventId } from '../../../../shared/bots/bot-items'
import { SHARE_BY_BOT } from '../../../../shared/bots/bot-share-rpc-methods'
import { BotItemsOwnerDismiss } from '../../../../shared/rpc-contract/bots-items-params'
import { defineMethod } from '../core'
import { noteBotItemDismissal } from './bots-items-mail'
import { assertItemsOfBot, ownerActor } from './bots-items-owner-person'
import { peopleItemsAccess } from './bots-items-people'
import { resolveItem } from './bots-items-write-support'

export const BOT_ITEMS_OWNER_DISMISS = defineMethod({
  name: 'bots.items.owner.dismiss',
  permission: 'workspace',
  share: SHARE_BY_BOT,
  params: BotItemsOwnerDismiss,
  handler: async (params, context) => {
    const actor = ownerActor(context)
    const { botItems } = context.runtime
    const people =
      params.peopleScope && peopleItemsAccess(context, params.peopleScope, params.botId)
    const store = people?.store ?? botItems.store()
    const items = await Promise.all(params.items.map((ref) => resolveItem(store, ref)))
    assertItemsOfBot(params.botId, items)
    people?.assertCurrent()
    // The phone's gateway ends its command here when the owner or its deadline no longer stands.
    context.gatewayCommand?.beforeEffect()
    const result = await store.ownerDismiss(
      items.map((item) => item.uid),
      actor,
      undefined,
      params.questionIds
    )
    const written = result.items.flatMap(({ uid, eventId }) =>
      eventId === null ? [] : [{ uid, eventId }]
    )
    const moved = items.filter((item) => written.some(({ uid }) => uid === item.uid))
    if (people) {
      people.changed(moved)
      people.assertCurrent()
    } else if (moved.length > 0) {
      botItems.changed(moved)
      await noteBotItemDismissal(context.runtime, store, written)
    }
    return {
      items: result.items.map(({ uid, eventId, unchanged }) => ({
        uid,
        eventId: eventId === null ? null : botItemEventId(eventId),
        woke: false,
        ...(unchanged ? { unchanged } : {})
      }))
    }
  }
})
