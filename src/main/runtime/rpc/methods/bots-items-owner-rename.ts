// The owner renames an item from its panel.
import { BotItemsOwnerRename } from '../../../../shared/rpc-contract/bots-items-params'
import { defineMethod } from '../core'
import { assertItemsOfBot, ownerActor } from './bots-items-owner-person'
import { resolveItem } from './bots-items-write-support'

export const BOT_ITEMS_OWNER_RENAME = defineMethod({
  name: 'bots.items.owner.rename',
  permission: 'workspace',
  share: 'not-shared',
  params: BotItemsOwnerRename,
  handler: async ({ botId, item, title, expectedVersion }, context) => {
    const actor = ownerActor(context)
    const { botItems } = context.runtime
    const store = botItems.store()
    const record = await resolveItem(store, item)
    assertItemsOfBot(botId, [record])
    const result = await store.ownerRename(record.uid, title, expectedVersion, actor)
    if (result.eventId !== null) {
      botItems.changed([record])
    }
    return { title: title.trim() }
  }
})
