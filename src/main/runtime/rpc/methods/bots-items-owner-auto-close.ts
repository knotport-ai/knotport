// The owner lets a bot close an item itself once its work clears, or takes that back: the only way
// `autoClose` is ever granted (bot-item-acceptance.ts reads it from the owner's `edited` event alone).
import { botItemEventId } from '../../../../shared/bots/bot-items'
import { BotItemsOwnerAutoClose } from '../../../../shared/rpc-contract/bots-items-params'
import { defineMethod } from '../core'
import { assertItemsOfBot, ownerActor } from './bots-items-owner-person'
import { resolveItem } from './bots-items-write-support'

export const BOT_ITEMS_OWNER_AUTO_CLOSE = defineMethod({
  name: 'bots.items.owner.autoClose',
  permission: 'workspace',
  share: 'not-shared',
  params: BotItemsOwnerAutoClose,
  handler: async ({ botId, item, autoClose }, context) => {
    const actor = ownerActor(context)
    const { botItems } = context.runtime
    const store = botItems.store()
    const record = await resolveItem(store, item)
    assertItemsOfBot(botId, [record])
    const result = await store.ownerAutoClose(
      record.uid,
      autoClose,
      actor,
      Date.now(),
      botItems.deliveriesClose(record.ownerBotId)
    )
    if (result.eventId !== null) {
      botItems.changed([record])
      await botItems.sendOwedMail()
    }
    return {
      autoClose,
      eventId: result.eventId === null ? null : botItemEventId(result.eventId)
    }
  }
})
