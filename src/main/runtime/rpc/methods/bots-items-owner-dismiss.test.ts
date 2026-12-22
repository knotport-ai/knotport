import { afterEach, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { botItemEventId } from '../../../../shared/bots/bot-items'
import { botItemDeliveryAsk } from '../../../../shared/bots/bot-item-delivery'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import type { BotItemBotActor } from '../../../bots/bot-items-input'
import type { BotItemRecord } from '../../../bots/bot-items-schema'
import { BotItemsStore } from '../../../bots/bot-items-store'
import type { RpcContext } from '../core'
import { BOT_ITEMS_OWNER_METHODS } from './bots-items-owner-methods'

const AGENT: BotItemBotActor = { kind: 'bot', botId: 'bot-1', chatId: 'chat-1' }
const BOT: Bot = makeTestBot({ id: 'bot-1' })

const stores: BotItemsStore[] = []
afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

function rig() {
  const store = BotItemsStore.open(':memory:')
  stores.push(store)
  const changed = vi.fn()
  const sendOwedMail = vi.fn()
  const context = {
    runtime: {
      bots: { assertEnabled: () => {}, list: () => [BOT] },
      botItems: {
        store: () => store,
        changed,
        sendOwedMail,
        views: async (records: readonly BotItemRecord[]) =>
          records.map((record) => ({ uid: record.uid, status: record.status }))
      }
    }
  }
  const call = async (name: string, input: Record<string, unknown>) => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each method parses its own params below
    const method = BOT_ITEMS_OWNER_METHODS.find((entry) => entry.name === name) as unknown as {
      params: { parse: (value: unknown) => unknown }
      handler: (params: unknown, context: RpcContext) => Promise<unknown>
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only these context parts
    const rpcContext = context as unknown as RpcContext
    return await method.handler(method.params.parse({ botId: 'bot-1', ...input }), rpcContext)
  }
  const deliver = () => {
    const { uid } = store.add(
      {
        ownerBotId: 'bot-1',
        chatId: 'chat-1',
        source: { kind: 'home', title: null },
        title: 'Fix the check',
        status: 'working',
        links: []
      },
      AGENT
    )
    store.set(uid, { status: 'needs_you', ask: botItemDeliveryAsk('Fixed.'), revision: {} }, AGENT)
    return { uid, questionId: botItemEventId(store.get(uid)!.questionEvent!) }
  }
  return { store, changed, sendOwedMail, call, deliver }
}

it('announces what it dismissed and never sends the owed mail', async () => {
  const { store, changed, sendOwedMail, call, deliver } = rig()
  const { uid, questionId } = deliver()
  const read = await call('bots.items.owner.dismiss', {
    items: [uid],
    questionIds: { [uid]: questionId }
  })
  expect(read).toEqual({
    items: [{ uid, eventId: botItemEventId(store.get(uid)!.lastEventId), woke: false }]
  })
  expect(store.get(uid)!.status).toBe('done')
  expect(changed).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ uid })])
  expect(sendOwedMail).not.toHaveBeenCalled()
  expect(store.owedMail(0).mails).toEqual([])
  expect(await call('bots.items.owner.dismiss', { items: [uid] })).toEqual({
    items: [{ uid, eventId: null, woke: false, unchanged: true }]
  })
  expect(changed).toHaveBeenCalledOnce()
})

it("refuses another bot's item", async () => {
  const { store, call, deliver } = rig()
  const { uid } = deliver()
  await expect(call('bots.items.owner.dismiss', { botId: 'bot-2', items: [uid] })).rejects.toThrow()
  expect(store.get(uid)!.status).toBe('needs_you')
})

it('lists the older deliveries with every read, and dismisses them in one call', async () => {
  const { store, call, deliver } = rig()
  const [first, second, latest] = [deliver(), deliver(), deliver()]
  expect(await call('bots.items.owner.list', {})).not.toHaveProperty('olderDeliveries')
  store.ownerStatus({ uids: [latest.uid], to: 'done' }, { kind: 'owner' })
  const olderDeliveries = [first, second]
  expect(await call('bots.items.owner.list', {})).toMatchObject({ olderDeliveries })
  expect(await call('bots.items.owner.list', { uids: [latest.uid] })).toMatchObject({
    olderDeliveries
  })
  await call('bots.items.owner.dismiss', {
    items: olderDeliveries.map(({ uid }) => uid),
    questionIds: Object.fromEntries(olderDeliveries.map(({ uid, questionId }) => [uid, questionId]))
  })
  expect(await call('bots.items.owner.list', {})).not.toHaveProperty('olderDeliveries')
})
