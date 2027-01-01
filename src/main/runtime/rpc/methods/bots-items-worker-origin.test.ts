import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { BotItemHandling, botItemMailRead } from '../../../bots/bot-item-handling'
import { BotItemsStore } from '../../../bots/bot-items-store'
import {
  checkedWorkerOrigin,
  noteOwnersBotUsedWorker,
  withBotItemReminder,
  workerStartOrigin
} from './bots-items-worker-origin'

const COMMENTED_AT = Date.UTC(2026, 0, 5)
/** What a start that names no item is linked to. */
const originOf = async (ctx: Parameters<typeof workerStartOrigin>[1]) =>
  (await workerStartOrigin(undefined, ctx, true))?.origin

/** The turn each chat's agent runs now. */
const running = vi.hoisted(() => new Map<string, string>())
vi.mock('../../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    publishedWork: (sessionId: string) => {
      const itemId = running.get(sessionId)
      return itemId ? { activeTurn: { item: { itemId } } } : null
    }
  })
}))

vi.mock('./bots-items-caller', () => ({
  itemsAccess: () => ({ kind: 'everyone' }),
  itemsWriter: (sessionId: string) => {
    if (sessionId === 'ordinary') {
      throw new Error('Not a bot chat')
    }
    return {
      bot: { id: sessionId },
      sessionId,
      actor: { kind: 'bot', botId: sessionId, chatId: `${sessionId}-chat` },
      source: { kind: sessionId === 'shared' ? 'chat' : sessionId },
      actsForAccounts: sessionId === 'shared' ? ['account'] : null
    }
  }
}))

describe('worker-start --item', () => {
  it('starts a worker on another agent’s open item, never on a closed one', async () => {
    const store = BotItemsStore.open(':memory:')
    const actor = { kind: 'bot', botId: 'owner', chatId: 'owner-chat' } as const
    const add = (title: string) =>
      store.add(
        {
          ownerBotId: 'owner',
          chatId: 'owner-chat',
          source: { kind: 'home', title: null },
          title,
          status: 'working',
          links: [],
          selfClosing: true
        },
        actor
      ).uid
    const open = add('Open')
    const closed = add('Closed')
    store.close(closed, 'done', undefined, actor)
    const remote = {
      byNumber: async (n: number) => store.byNumber(n),
      get: async (uid: string) => store.get(uid),
      links: async (uid: string) => store.links(uid)
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the check reads only these fields of the context.
    const context = {
      orchestrationCaller: { sessionId: 'helper' },
      runtime: {
        bots: { assertEnabled: () => {} },
        // ctx_second follows up ctx_first.
        getOrchestrationDb: () => ({
          getDispatchContextById: (id: string) => ({
            follow_up_of_dispatch_id: id === 'ctx_second' ? 'ctx_first' : null
          })
        }),
        botItems: { store: () => remote, owningChat: () => ({ title: null }) }
      }
    } as unknown as Parameters<typeof checkedWorkerOrigin>[1]
    await expect(checkedWorkerOrigin('bot-item:1', context)).resolves.toMatchObject({
      origin: `bot-item:${open}`
    })
    await expect(checkedWorkerOrigin('bot-item:2', context)).rejects.toThrow(/is done/)
    // A full item refuses before the worker starts, as `item link` does.
    const refs = Array.from({ length: 999 }, (_, i) => ({ kind: 'url', ref: `u:${i}` }) as const)
    store.link(open, [...refs, { kind: 'dispatch', ref: 'ctx_first' }], actor)
    await expect(checkedWorkerOrigin('bot-item:1', context)).rejects.toThrow(
      'An item takes up to 1000 links.'
    )
    // A follow-up of a worker the item links adds no link, so a full item still takes it.
    await expect(checkedWorkerOrigin('bot-item:1', context, 'ctx_second')).resolves.toMatchObject({
      origin: `bot-item:${open}`
    })
    await expect(checkedWorkerOrigin('bot-item:1', context, 'ctx_other')).rejects.toThrow(
      'An item takes up to 1000 links.'
    )
    store.dispose()
  })
})

it('advises only eligible unlinked bot chats on successful local starts', () => {
  const ready = { state: 'ready', dispatchId: 'ctx_local' }
  function start(sessionId: string, terminalHandle: string | null = null) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the writer and access checks are stubbed above.
    const ctx = { orchestrationCaller: { sessionId, terminalHandle } } as unknown as Parameters<
      typeof withBotItemReminder
    >[1]
    return withBotItemReminder(ready, ctx)
  }
  expect(start('home')).toMatchObject({
    itemReminder: expect.stringContaining('bot item link <n> dispatch:ctx_local')
  })
  expect(start('chat')).toMatchObject({ itemReminder: expect.stringContaining('--item <n>') })
  for (const excluded of ['automation', 'thread', 'shared', 'ordinary']) {
    expect(start(excluded)).toBe(ready)
  }
  expect(start('home', 'nested-worker')).toBe(ready)
})

describe('worker-start without --item', () => {
  beforeEach(() => {
    running.clear()
    running.set('home', 'turn-1')
  })

  /** A bot's chat over real items and the real record of what its turns are about. */
  function host(sessionId = 'home') {
    const store = BotItemsStore.open(':memory:')
    onTestFinished(() => store.dispose())
    const handling = new BotItemHandling(
      () => {},
      () => COMMENTED_AT
    )
    const read = new Set<string>()
    const settings: { botWorkersIntro?: string } = {}
    const actor = { kind: 'bot', botId: sessionId, chatId: `${sessionId}-chat` } as const
    const get = vi.fn(async (uid: string) => store.get(uid))
    const links = vi.fn(async (uid: string) => store.links(uid))
    const getMessageById = vi.fn((id: string): { read: number } | undefined => ({
      read: read.has(id) ? 1 : 0
    }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the writer and access checks are stubbed above; the rest is read here.
    const ctx = {
      orchestrationCaller: { sessionId, terminalHandle: null },
      runtime: {
        bots: { list: () => [], assertEnabled: () => {} },
        getOrchestrationDb: () => ({ getMessageById }),
        requireStore: () => ({
          getSettings: () => settings,
          updateSettings: (updates: typeof settings) => Object.assign(settings, updates)
        }),
        botItems: {
          openedStore: () => ({ get }),
          store: () => ({ get, links }),
          owningChat: () => ({ title: null }),
          handling
        }
      }
    } as unknown as Parameters<typeof workerStartOrigin>[1]
    const add = (title: string, ownerBotId: string = sessionId) =>
      store.add(
        {
          ownerBotId,
          chatId: actor.chatId,
          source: { kind: 'home', title: null },
          title,
          status: 'working',
          links: [],
          selfClosing: true
        },
        { ...actor, botId: ownerBotId }
      ).uid
    /** The bot adds an item in the turn it runs now. */
    const added = (title: string) => {
      const uid = add(title)
      handling.added(sessionId, uid, running.get(sessionId)!)
      return uid
    }
    /** The owner comments on an item, and its mail is stored for the bot's chat. */
    const comment = (uid: string) => {
      store.ownerComment(uid, 'And?', { kind: 'owner' }, [], COMMENTED_AT)
      const mails = store
        .owedMail(0)
        .mails.filter((mail) =>
          mail.changes.some(({ event, item }) => item.uid === uid && event.actor.kind === 'owner')
        )
      const id = `mail-${uid}`
      for (const mail of mails) {
        handling.mailed(mail, makeTestBot({ id: sessionId }), { id, sessionId })
      }
      return {
        /** It opens the chat's next turn. */
        opensTurn: () =>
          handling.handedOver(sessionId, {
            kind: 'agent',
            senders: [],
            orchestration: {
              message: 'mail-notice',
              mailbox: `knotport_session_id:${sessionId}`,
              dispatchId: null,
              messages: [{ messageId: id, runId: 'legacy', from: 'items' }]
            }
          }),
        /** The running turn reads it. */
        isRead: () => read.add(id)
      }
    }
    return {
      store,
      ctx,
      add,
      added,
      comment,
      handling,
      get,
      links,
      getMessageById,
      settings,
      actor
    }
  }
  const linked = (uid: string) => `bot-item:${uid}`

  it('links the one item its running turn added', async () => {
    const { ctx, add, added } = host()
    const uid = added('Check the paper')
    // Added since the turn began, but not by it: another chat's, the owner's, a schedule's.
    add('Elsewhere')
    await expect(originOf(ctx)).resolves.toBe(linked(uid))
    // Two of them: the bot has to say which.
    added('Check the talk')
    await expect(originOf(ctx)).resolves.toBeUndefined()
  })

  it('links nothing its running turn did not add', async () => {
    const { ctx, add, added, handling } = host()
    add('Check the paper')
    await expect(originOf(ctx)).resolves.toBeUndefined()
    // The turn before this one added it.
    added('Check the talk')
    running.set('home', 'turn-2')
    await expect(originOf(ctx)).resolves.toBeUndefined()
    running.set('home', 'turn-1')
    handling.turnEnded('home')
    await expect(originOf(ctx)).resolves.toBeUndefined()
  })

  it('links nothing while no turn of its chat runs', async () => {
    const { ctx, added, get } = host()
    added('Check the paper')
    running.clear()
    await expect(originOf(ctx)).resolves.toBeUndefined()
    expect(get).not.toHaveBeenCalled()
  })

  it('links the item whose comment the turn was handed, however old, never just any open one', async () => {
    const { store, ctx, add, comment, actor } = host()
    const uid = add('Check the paper')
    add('Something else')
    comment(uid).opensTurn()
    await expect(originOf(ctx)).resolves.toBe(linked(uid))
    store.close(uid, 'done', undefined, actor)
    await expect(originOf(ctx)).resolves.toBeUndefined()
  })

  it('leaves out a comment that has not reached the turn, until the turn reads it', async () => {
    const { ctx, add, added, comment } = host()
    const other = add('Check the menu')
    const mail = comment(other)
    await expect(originOf(ctx)).resolves.toBeUndefined()
    const uid = added('Check the paper')
    await expect(originOf(ctx)).resolves.toBe(linked(uid))
    mail.isRead()
    await expect(originOf(ctx)).resolves.toBeUndefined()
  })

  // It reads the item, then checks it as a named one: the item again and what it links.
  const reads = {
    'read the item': (at: ReturnType<typeof host>, change: () => void) =>
      at.get.mockImplementationOnce(async (id) => {
        change()
        return at.store.get(id)
      }),
    'checked the item': (at: ReturnType<typeof host>, change: () => void) =>
      at.get.mockImplementation(async (id) => {
        if (at.get.mock.calls.length === 2) {
          change()
        }
        return at.store.get(id)
      }),
    'checked its links': (at: ReturnType<typeof host>, change: () => void) =>
      at.links.mockImplementationOnce(async (id) => {
        change()
        return at.store.links(id)
      })
  }

  describe.each(Object.entries(reads))('while it %s', (_, during) => {
    it('links nothing once the turn added another item', async () => {
      const at = host()
      at.added('Check the paper')
      const change = vi.fn(() => void at.added('Check the talk'))
      during(at, change)
      await expect(originOf(at.ctx)).resolves.toBeUndefined()
      expect(change).toHaveBeenCalledOnce()
    })

    it('links nothing once the turn read a comment on another item', async () => {
      const at = host()
      const other = at.add('Check the menu')
      at.added('Check the paper')
      const change = vi.fn(() => at.comment(other).isRead())
      during(at, () => void change())
      await expect(originOf(at.ctx)).resolves.toBeUndefined()
      expect(change).toHaveBeenCalledOnce()
    })

    it('links nothing once another turn runs, or none', async () => {
      for (const next of ['turn-2', null]) {
        running.set('home', 'turn-1')
        const at = host()
        const uid = at.added('Check the paper')
        await expect(originOf(at.ctx)).resolves.toBe(linked(uid))
        at.get.mockClear()
        during(at, () => void (next ? running.set('home', next) : running.delete('home')))
        await expect(originOf(at.ctx)).resolves.toBeUndefined()
      }
    })
  })

  it('links nothing while it cannot tell whether the turn read a comment on another item', async () => {
    const { ctx, add, added, comment, getMessageById } = host()
    comment(add('Check the menu'))
    const uid = added('Check the paper')
    await expect(originOf(ctx)).resolves.toBe(linked(uid))
    getMessageById.mockImplementation(() => {
      throw new Error('locked')
    })
    await expect(originOf(ctx)).resolves.toBeUndefined()
    // Nor when that mail is not to be found.
    getMessageById.mockReturnValue(undefined)
    await expect(originOf(ctx)).resolves.toBeUndefined()
  })

  it('links nothing once the bot answered a comment on another item it may have read', async () => {
    const { store, ctx, add, added, comment, handling, getMessageById, actor } = host()
    const other = add('Check the menu')
    const uid = added('Check the paper')
    comment(other)
    await expect(originOf(ctx)).resolves.toBe(linked(uid))
    store.comment(other, 'On it.', actor, [], COMMENTED_AT + 1)
    const events = async (...args: Parameters<typeof store.events>) => store.events(...args)
    // The mail can't be read just when the bot answers, which takes the item's mark off.
    await handling.botWrote({ events }, other, 'home')
    getMessageById.mockReturnValueOnce(undefined)
    await expect(originOf(ctx)).resolves.toBeUndefined()
    // Nor once it can be, and says the turn had it.
    getMessageById.mockReturnValue({ read: 1 })
    await expect(originOf(ctx)).resolves.toBeUndefined()
  })

  describe('after a turn that ended while its mail could not be looked up', () => {
    /** The owner commented on an open item while `turn-1` ran, then asks for something else. */
    async function nextTurn(before: { reads: boolean }) {
      const at = host()
      const uid = at.add('Check the menu')
      const mail = at.comment(uid)
      if (before.reads) {
        mail.isRead()
        await expect(originOf(at.ctx)).resolves.toBe(linked(uid))
      }
      const lookUp = at.getMessageById.getMockImplementation()!
      at.getMessageById.mockImplementation(() => {
        throw new Error('locked')
      })
      at.handling.turnEnded('home', botItemMailRead(at.ctx.runtime))
      at.getMessageById.mockImplementation(lookUp)
      running.set('home', 'turn-2')
      const isWaiting = () =>
        at.handling.of(at.store.get(uid)!, [makeTestBot({ id: 'home' })]) !== undefined
      // Nothing says its owner was answered.
      expect(isWaiting()).toBe(true)
      return { ...at, uid, mail, isWaiting }
    }

    it('never links the comment that turn read to work of the next, which was handed none', async () => {
      const { ctx, added, handling, isWaiting } = await nextTurn({ reads: true })
      await expect(originOf(ctx)).resolves.toBeUndefined()
      // The next turn may have read it too, so its own item is not known to be the only one.
      added('Check the paper')
      await expect(originOf(ctx)).resolves.toBeUndefined()
      // Once a turn ends with the mail known to be read, no later one is asked about it.
      handling.turnEnded('home', botItemMailRead(ctx.runtime))
      expect(isWaiting()).toBe(false)
      running.set('home', 'turn-3')
      const uid = added('Check the talk')
      await expect(originOf(ctx)).resolves.toBe(linked(uid))
    })

    it('links the comment once the next turn is handed it', async () => {
      const { ctx, uid, mail } = await nextTurn({ reads: false })
      mail.opensTurn()
      await expect(originOf(ctx)).resolves.toBe(linked(uid))
    })

    it('links the comment once the next turn is seen without it and then reads it', async () => {
      const { ctx, uid, mail } = await nextTurn({ reads: false })
      await expect(originOf(ctx)).resolves.toBeUndefined()
      mail.isRead()
      await expect(originOf(ctx)).resolves.toBe(linked(uid))
    })
  })

  it('sees both items of a turn however many open ones the bot has', async () => {
    const { ctx, add, added, comment } = host()
    const old = add('The oldest of them')
    for (let at = 0; at < 60; at++) {
      add(`Open item ${at}`)
    }
    comment(old).opensTurn()
    await expect(originOf(ctx)).resolves.toBe(linked(old))
    added('Check the paper')
    await expect(originOf(ctx)).resolves.toBeUndefined()
  })

  it("never links another bot's item", async () => {
    const { ctx, add, handling } = host()
    handling.added('home', add('Theirs', 'another-bot'), 'turn-1')
    await expect(originOf(ctx)).resolves.toBeUndefined()
  })

  it.each(['automation', 'thread', 'shared', 'ordinary'])(
    'links nothing and owes no card from %s',
    async (sessionId) => {
      running.set(sessionId, 'turn-1')
      const { ctx, added, settings } = host(sessionId)
      added('Check the paper')
      await expect(originOf(ctx)).resolves.toBeUndefined()
      noteOwnersBotUsedWorker({ state: 'ready' }, ctx)
      expect(settings).toEqual({})
    }
  )

  it("owes the owner a card once their bot's first worker surely has the work", () => {
    const { ctx, settings } = host()
    // Refused, unknown, or still waiting its turn.
    for (const outcome of [
      { state: 'failed' },
      { state: 'unknown' },
      { state: 'starting' },
      null
    ]) {
      noteOwnersBotUsedWorker(outcome, ctx)
      expect(settings).toEqual({})
    }
    noteOwnersBotUsedWorker({ state: 'ready' }, ctx)
    expect(settings).toEqual({ botWorkersIntro: 'due' })
  })
})
