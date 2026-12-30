// The owner moves items to another status from the panel, one at a time or many.
import { botItemEventId } from '../../../../shared/bots/bot-items'
import { SHARE_BY_BOT } from '../../../../shared/bots/bot-share-rpc-methods'
import { BotItemsOwnerStatus } from '../../../../shared/rpc-contract/bots-items-params'
import { defineMethod } from '../core'
import { assertItemsOfBot, ownerActor } from './bots-items-owner-person'
import { peopleItemsAccess } from './bots-items-people'
import { yesByMoving } from './bots-items-proposal-yes'
import { resolveItem } from './bots-items-write-support'

export const BOT_ITEMS_OWNER_STATUS = defineMethod({
  name: 'bots.items.owner.status',
  permission: 'workspace',
  share: SHARE_BY_BOT,
  params: BotItemsOwnerStatus,
  handler: async (params, context) => {
    const actor = ownerActor(context)
    const { botItems } = context.runtime
    const people =
      params.peopleScope && peopleItemsAccess(context, params.peopleScope, params.botId)
    const store = people?.store ?? botItems.store()
    const items = await Promise.all(params.items.map((ref) => resolveItem(store, ref)))
    assertItemsOfBot(params.botId, items)
    people?.assertCurrent()
    // Moving on an item that asks for a proposal is a yes to it, and is held to what every yes is.
    const said = {
      text: params.comment?.trim() ? params.comment : null,
      by: actor,
      confirmBeside: params.confirmBeside
    }
    const moved =
      people || params.status !== 'working'
        ? { started: new Map<string, number | null>(), rest: items.map(({ uid }) => uid) }
        : await yesByMoving(context.runtime, items, said)
    const result = await store.ownerStatus(
      {
        uids: moved.rest,
        to: params.status,
        ...(params.reason !== undefined ? { reason: params.reason } : {}),
        ...(params.note !== undefined ? { note: params.note } : {}),
        ...(params.comment !== undefined ? { comment: params.comment } : {})
      },
      actor
    )
    if (people) {
      people.changed(items)
      people.assertCurrent()
    } else {
      botItems.changed(items)
      await botItems.sendOwedMail()
    }
    if ('why' in moved && moved.why) {
      throw moved.why
    }
    const outcomes = new Map(result.items.map((entry) => [entry.uid, entry]))
    for (const [uid, eventId] of moved.started) {
      outcomes.set(uid, { uid, eventId, woke: true })
    }
    return {
      items: items.flatMap(({ uid }) => {
        const entry = outcomes.get(uid)
        return entry
          ? { ...entry, eventId: entry.eventId === null ? null : botItemEventId(entry.eventId) }
          : []
      })
    }
  }
})
