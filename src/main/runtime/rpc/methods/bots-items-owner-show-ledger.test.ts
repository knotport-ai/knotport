import { afterEach, expect, it, vi } from 'vitest'
import type { BotItem, BotItemLinkView } from '../../../../shared/bots/bot-items'
import {
  BOT_ITEM_DELIVERY_ACCEPT,
  BOT_ITEM_DELIVERY_REQUEST_CHANGES,
  botItemDeliveryAsk
} from '../../../../shared/bots/bot-item-delivery'
import type { BotItemBotActor } from '../../../bots/bot-items-input'
import type { BotItemRecord } from '../../../bots/bot-items-schema'
import { BotItemsStore } from '../../../bots/bot-items-store'
import type { RpcContext } from '../core'
import { BOT_ITEMS_OWNER_METHODS } from './bots-items-owner-methods'

// The owner's own view of an item (`bots.items.owner.show`) carries what the acceptance gate knows, as the
// bot's `show` does: whether the owner let the bot close it, and the delivery and acceptance ledger.

const AGENT: BotItemBotActor = { kind: 'bot', botId: 'bot-1', chatId: 'chat-1' }
const OWNER = { kind: 'owner' } as const
/** The host's clock, pinned: every write in these tests happens at this moment. */
const NOW = 1_800_000_000_000

const stores: BotItemsStore[] = []
afterEach(() => {
  stores.splice(0).forEach((store) => store.dispose())
  vi.useRealTimers()
})

function harness() {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  const store = BotItemsStore.open(':memory:')
  stores.push(store)
  const linked: { views: BotItemLinkView[] } = { views: [] }
  const context = {
    runtime: {
      bots: { assertEnabled: () => {} },
      botItems: {
        store: () => store,
        deliveriesClose: () => false,
        views: async (records: readonly BotItemRecord[]) =>
          records.map((record) => ({
            uid: record.uid,
            owner: { botId: record.ownerBotId, name: null },
            title: record.title,
            status: record.status,
            links: linked.views
          }))
      }
    }
  }
  const method = BOT_ITEMS_OWNER_METHODS.find((entry) => entry.name === 'bots.items.owner.show')!
  const show = async (uid: string): Promise<BotItem> => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only these context parts
    const rpcContext = context as unknown as RpcContext
    const read = await method.handler(
      method.params.parse({ botId: 'bot-1', item: uid }),
      rpcContext
    )
    return read.item
  }
  const add = () =>
    store.add(
      {
        ownerBotId: 'bot-1',
        chatId: 'chat-1',
        source: { kind: 'home', title: null },
        title: 'Fix the flaky test',
        status: 'working',
        links: [{ kind: 'dispatch', ref: 'ctx_1' }]
      },
      AGENT
    ).uid
  const deliver = (uid: string, revision = {}) => {
    store.set(uid, { status: 'needs_you', ask: botItemDeliveryAsk('Fixed.'), revision }, AGENT)
    return store.get(uid)!.questionEvent!
  }
  return { store, linked, show, add, deliver }
}

it('shows the owner the ledger: v1 sent back, v2 waiting with how far it got', async () => {
  const { store, show, add, deliver } = harness()
  const uid = add()
  expect(await show(uid)).not.toHaveProperty('deliveries')
  const v1 = deliver(uid, { maturity: 'local-only' })
  store.ownerComment(uid, BOT_ITEM_DELIVERY_REQUEST_CHANGES, OWNER, [], NOW, undefined, v1)
  const v2 = deliver(uid, { maturity: 'pr-open', branch: 'fix/flaky' })
  expect((await show(uid)).deliveries).toEqual([
    expect.objectContaining({ rev: 1, deliveryId: `e${v1}`, outcome: 'changes-requested' }),
    expect.objectContaining({
      rev: 2,
      deliveryId: `e${v2}`,
      maturity: 'pr-open',
      branch: 'fix/flaky',
      outcome: 'pending'
    })
  ])
})

it('shows the owner’s grant to close, which their own view lacked before', async () => {
  const { store, show, add } = harness()
  const uid = add()
  expect(await show(uid)).not.toHaveProperty('autoClose')
  store.ownerAutoClose(uid, true, OWNER)
  expect(await show(uid)).toMatchObject({ autoClose: true })
})

it('shows an accepted revision superseded once a linked worker settles after the acceptance', async () => {
  const { store, linked, show, add, deliver } = harness()
  const uid = add()
  const v1 = deliver(uid)
  store.ownerComment(uid, BOT_ITEM_DELIVERY_ACCEPT, OWNER, [], NOW, undefined, v1)
  const decidedAt = store.closeFacts(uid).revisions[0]!.decidedAt!
  expect((await show(uid)).deliveries).toEqual([expect.objectContaining({ outcome: 'accepted' })])
  linked.views = [
    {
      kind: 'dispatch',
      ref: 'ctx_1',
      latest: null,
      title: null,
      state: 'completed',
      host: null,
      startedAt: null,
      settledAt: decidedAt + 1_000,
      report: null,
      pr: null
    }
  ]
  expect((await show(uid)).deliveries).toEqual([
    expect.objectContaining({ outcome: 'superseded', decision: 'accept' })
  ])
})
