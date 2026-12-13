import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { BotItemsStore } from './bot-items-store'
import type { BotItemBotActor, BotItemOwnerActor } from './bot-items-input'

it('persists only the chosen item title and rejects a stale update', () => {
  const dir = mkdtempSync(join(tmpdir(), 'knotport-item-rename-'))
  const path = join(dir, 'items.sqlite')
  const bot: BotItemBotActor = { kind: 'bot', botId: 'bot', chatId: 'home' }
  const owner: BotItemOwnerActor = { kind: 'owner' }
  let store = BotItemsStore.open(path)
  try {
    const add = (title: string) =>
      store.add(
        {
          ownerBotId: bot.botId,
          chatId: bot.chatId,
          source: { kind: 'home', title: null },
          title,
          status: 'working',
          links: []
        },
        bot
      ).uid
    const first = add('First item')
    const second = add('Second item')
    const before = store.get(first)!
    store.ownerRename(first, 'Renamed first item', before.version, owner)
    expect(() => store.ownerRename(first, 'Stale title', before.version, owner)).toThrow()
    store.dispose()
    store = BotItemsStore.open(path)
    expect(store.get(first)).toMatchObject({
      title: 'Renamed first item',
      chatId: 'home',
      ownerBotId: 'bot',
      status: 'working'
    })
    expect(store.get(second)?.title).toBe('Second item')
    expect(store.events(first, before.lastEventId, 10)).toMatchObject([
      {
        kind: 'edited',
        actor: owner,
        data: { fields: { title: { from: 'First item', to: 'Renamed first item' } } }
      }
    ])
  } finally {
    store.dispose()
    rmSync(dir, { recursive: true, force: true })
  }
})
