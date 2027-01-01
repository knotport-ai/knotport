import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessageSource } from '../../shared/agent-session/journal/agent-session-message-source'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../shared/bot-types'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import { botItemEventId } from '../../shared/bots/bot-items'
import {
  BOT_ITEM_HANDLING_EXPECT_MS,
  BOT_ITEM_HANDLING_MAX_MS,
  BotItemHandling,
  botItemMailRead,
  botWorkWithItemTurns
} from './bot-item-handling'
import type { BotItemBotActor, BotItemOwnerActor } from './bot-items-input'
import type { BotItemMail, BotItemRecord } from './bot-items-schema'
import { BotItemsStore } from './bot-items-store'
import type { BotSessionWiringDeps } from './bot-session-wiring-deps'

const NOW = 1_800_000_000_000
const SESSION = 'home-session'
const AGENT: BotItemBotActor = { kind: 'bot', botId: 'pilot', chatId: SESSION }
const OWNER: BotItemOwnerActor = { kind: 'owner' }
const BOT: Bot = makeTestBot({ id: 'pilot', name: 'Pilot' })

const stores: BotItemsStore[] = []
afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

/** One bot item in a real store, with the calls the host makes around an owner comment. */
function rig() {
  const store = BotItemsStore.open(':memory:')
  stores.push(store)
  const { uid } = store.add(
    {
      ownerBotId: BOT.id,
      chatId: SESSION,
      source: { kind: 'home', title: null },
      title: 'Ship the release',
      status: 'working',
      links: []
    },
    AGENT,
    NOW
  )
  store.markMailSent(store.owedMail(0).mails.flatMap((mail) => mail.changes.map((c) => c.event.id)))
  const changed = vi.fn<(items: readonly Pick<BotItemRecord, 'uid' | 'ownerBotId'>[]) => void>()
  let clock = NOW
  const handling = new BotItemHandling(changed, () => clock)
  const remote = {
    events: async (id: string, after: number, limit: number) => store.events(id, after, limit)
  }
  const record = () => store.get(uid)!
  /** The owner comments, as the comment method does: stored, then shown before its mail is. */
  const ownerComment = (text: string, bot: Bot | null = BOT) => {
    const { eventId } = store.ownerComment(uid, text, OWNER, [], clock)
    handling.expect(record(), eventId!, bot ?? undefined)
    return eventId!
  }
  /** The host stores each owed mail for the bot's chat, as `sendBotItemMail` does. */
  const sendOwed = async (stored: (mail: BotItemMail) => boolean = () => true) => {
    const send = handling.sending(async (mail) => {
      if (stored(mail)) {
        handling.mailed(mail, BOT, { id: mailId(mail), sessionId: SESSION })
      }
      return true
    })
    for (const mail of store.owedMail(0).mails) {
      await send(mail)
      store.markMailSent(mail.changes.map(({ event }) => event.id))
    }
  }
  const view = () => handling.of(record(), [BOT])
  return {
    store,
    uid,
    handling,
    changed,
    remote,
    record,
    ownerComment,
    sendOwed,
    view,
    tick: (ms: number) => {
      clock += ms
    }
  }
}

const mailId = (mail: BotItemMail) => `msg_item_${botItemEventId(mail.id)}`

/** A turn's opening message carrying these orchestration mails, as the chat hands it over. */
function mailNotice(...messageIds: string[]): AgentMessageSource {
  return {
    kind: 'agent',
    senders: [],
    orchestration: {
      message: 'mail-notice',
      mailbox: `knotport_session_id:${SESSION}`,
      dispatchId: null,
      messages: messageIds.map((messageId) => ({ messageId, runId: 'legacy', from: 'items' }))
    }
  }
}

describe('an owner comment on a bot item', () => {
  it('shows the bot on it from the comment, through its turn, until that turn ends', async () => {
    const { ownerComment, sendOwed, handling, view, changed } = rig()
    const eventId = ownerComment('Please also publish the release notes')
    expect(view()).toEqual({ since: NOW, eventId: botItemEventId(eventId) })

    await sendOwed()
    expect(view()?.eventId).toBe(botItemEventId(eventId))

    // Another turn of the chat ends first: the mail is still queued behind it.
    handling.turnEnded(SESSION, () => false)
    expect(view()).toBeDefined()

    handling.handedOver(SESSION, mailNotice(`msg_item_${botItemEventId(eventId)}`))
    expect(view()).toBeDefined()
    changed.mockClear()
    handling.turnEnded(SESSION)
    expect(view()).toBeUndefined()
    expect(changed).toHaveBeenCalledWith([{ uid: expect.any(String), ownerBotId: BOT.id }])
  })

  it('clears when the turn ends silently, with nothing written on the item (NO_REPLY)', async () => {
    const { ownerComment, sendOwed, handling, view, store, uid } = rig()
    const eventId = ownerComment('Any update?')
    await sendOwed()
    handling.handedOver(SESSION, mailNotice(`msg_item_${botItemEventId(eventId)}`))
    const before = store.events(uid, 0, 100).length
    handling.turnEnded(SESSION)
    expect(store.events(uid, 0, 100)).toHaveLength(before)
    expect(view()).toBeUndefined()
  })

  it('clears at the end of a running turn the mail joined, once the agent read it', async () => {
    const { ownerComment, sendOwed, handling, view } = rig()
    ownerComment('One more thing')
    await sendOwed()
    handling.turnEnded('another-chat', () => true)
    expect(view()).toBeDefined()
    handling.turnEnded(SESSION, () => true)
    expect(view()).toBeUndefined()
  })

  it('clears when the turn fails, is stopped, or the chat refuses the send', async () => {
    const { ownerComment, sendOwed, handling, view } = rig()
    ownerComment('Retry the deploy')
    await sendOwed()
    handling.failed(SESSION)
    expect(view()).toBeUndefined()
  })

  it('clears when the bot answers on the item, but not when it only links a worker', async () => {
    const { ownerComment, sendOwed, handling, view, store, uid, remote } = rig()
    ownerComment('Can you check the CDN mirror too?')
    await sendOwed()

    store.link(uid, [{ kind: 'url', ref: 'https://example.com/run/1' }], AGENT, {}, NOW + 1)
    await handling.botWrote(remote, uid, BOT.id)
    expect(view()).toBeDefined()

    // Another bot's write is not this bot's answer.
    await handling.botWrote(remote, uid, 'someone-else')
    expect(view()).toBeDefined()

    store.comment(uid, 'On it: the mirror is next.', AGENT, [], NOW + 2)
    await handling.botWrote(remote, uid, BOT.id)
    expect(view()).toBeUndefined()
  })

  it('clears on the bot editing the item after the comment', async () => {
    const { ownerComment, sendOwed, handling, view, store, uid, remote } = rig()
    ownerComment('Add the CDN to done means')
    await sendOwed()
    store.set(uid, { doneMeans: 'Released, with CDN mirrors verified' }, AGENT, NOW + 1)
    await handling.botWrote(remote, uid, BOT.id)
    expect(view()).toBeUndefined()
  })

  it('marks an owner comment that reached the host another way once its mail is stored', async () => {
    const { store, uid, sendOwed, view, changed } = rig()
    store.ownerComment(uid, 'Answered from the phone', OWNER, [], NOW)
    expect(view()).toBeUndefined()
    await sendOwed()
    expect(view()).toBeDefined()
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('drops the mark when the mail is never stored for the chat', async () => {
    const { ownerComment, sendOwed, view, changed } = rig()
    ownerComment('Hello?')
    await sendOwed(() => false)
    expect(view()).toBeUndefined()
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('drops the mark when storing the mail throws', async () => {
    const { ownerComment, handling, store, view } = rig()
    ownerComment('Hello?')
    const send = handling.sending(async () => {
      throw new Error('mailbox closed')
    })
    await expect(send(store.owedMail(0).mails[0]!)).rejects.toThrow('mailbox closed')
    expect(view()).toBeUndefined()
  })
})

describe('items whose comment wakes no bot', () => {
  it('never marks an item assigned to the owner', () => {
    const { handling, record } = rig()
    handling.expect({ ...record(), assigneeKind: 'owner' }, 9, BOT)
    expect(handling.of(record(), [BOT])).toBeUndefined()
  })

  it('never marks an item of a paused bot, and drops one once its bot pauses', async () => {
    const { ownerComment, sendOwed, handling, record, view } = rig()
    const paused = { ...BOT, paused: true }
    ownerComment('Wake up', paused)
    expect(view()).toBeUndefined()

    ownerComment('Now?')
    await sendOwed()
    expect(handling.of(record(), [paused])).toBeUndefined()
    expect(view()).toBeUndefined()
  })

  it('never marks an item of a deleted bot, and drops one whose bot is gone', async () => {
    const { ownerComment, sendOwed, handling, record, view } = rig()
    ownerComment('Anyone?', null)
    expect(view()).toBeUndefined()
    ownerComment('Still there?')
    await sendOwed()
    expect(handling.of(record(), [])).toBeUndefined()
  })

  it('never marks a closed item', async () => {
    const { handling, record, store, uid } = rig()
    store.set(uid, { status: 'canceled', reason: 'Not needed' }, AGENT, NOW)
    handling.expect(record(), 99, BOT)
    expect(handling.of(record(), [BOT])).toBeUndefined()
  })
})

describe('marks nothing ends', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('drops a comment mark whose mail is never stored', () => {
    const { ownerComment, view, changed } = rig()
    ownerComment('Retried after a lost answer')
    vi.advanceTimersByTime(BOT_ITEM_HANDLING_EXPECT_MS)
    expect(changed).toHaveBeenCalledTimes(1)
    expect(view()).toBeUndefined()
  })

  it('drops a mark past its longest turn', async () => {
    const { ownerComment, sendOwed, view, tick } = rig()
    ownerComment('Long job')
    await sendOwed()
    tick(BOT_ITEM_HANDLING_MAX_MS + 1)
    expect(view()).toBeUndefined()
  })
})

it('tells item handling which mail each new turn took, and the work record each message', () => {
  const work = {
    turnNote: vi.fn<BotSessionWiringDeps['work']['turnNote']>(),
    handedOver: vi.fn<BotSessionWiringDeps['work']['handedOver']>(),
    turnEnded: vi.fn<BotSessionWiringDeps['work']['turnEnded']>()
  }
  const handedOver = vi.fn<BotItemHandling['handedOver']>()
  const wrapped = botWorkWithItemTurns(work, () => ({ handedOver }))
  const from = mailNotice('msg_item_e5')
  const message: AgentJournalMessageItem = { kind: 'message', role: 'user', blocks: [], from }
  wrapped.handedOver(SESSION, message)
  wrapped.turnEnded(SESSION)
  expect(work.handedOver).toHaveBeenCalledWith(SESSION, message)
  expect(handedOver).toHaveBeenCalledWith(SESSION, from)
  expect(work.turnEnded).toHaveBeenCalledWith(SESSION)
})

describe("the items a chat's running turn is about", () => {
  const read = (isRead: boolean | null) => () => isRead

  it('counts one it added itself for that turn only', () => {
    const { handling } = rig()
    handling.added(SESSION, 'mine', 'turn-1')
    expect(handling.ofTurn(SESSION, 'turn-1', read(false))).toEqual(['mine'])
    expect(handling.ofTurn(SESSION, 'turn-2', read(false))).toEqual([])
    expect(handling.ofTurn('another-chat', 'turn-1', read(false))).toEqual([])
    handling.turnEnded(SESSION)
    expect(handling.ofTurn(SESSION, 'turn-1', read(false))).toEqual([])
  })

  it('counts a comment that opened it, and still does once the bot answered on the item', async () => {
    const { ownerComment, sendOwed, handling, store, remote, uid } = rig()
    const eventId = ownerComment('Please also publish the release notes')
    await sendOwed()
    expect(handling.ofTurn(SESSION, 'turn-1', read(false))).toEqual([])
    handling.handedOver(SESSION, mailNotice(`msg_item_${botItemEventId(eventId)}`))
    expect(handling.ofTurn(SESSION, 'turn-1', read(false))).toEqual([uid])
    store.comment(uid, 'On it.', AGENT, [], NOW + 1)
    await handling.botWrote(remote, uid, BOT.id)
    expect(handling.ofTurn(SESSION, 'turn-1', read(false))).toEqual([uid])
    handling.failed(SESSION)
    expect(handling.ofTurn(SESSION, 'turn-1', read(false))).toEqual([])
  })

  it('counts a comment it read while it ran, past the answer too', async () => {
    const { ownerComment, sendOwed, handling, store, remote, uid } = rig()
    ownerComment('One more thing')
    await sendOwed()
    expect(handling.ofTurn(SESSION, 'turn-1', read(true))).toEqual([uid])
    store.comment(uid, 'Done as well.', AGENT, [], NOW + 1)
    await handling.botWrote(remote, uid, BOT.id)
    expect(handling.ofTurn(SESSION, 'turn-1', read(true))).toEqual([uid])
    handling.clear()
    expect(handling.ofTurn(SESSION, 'turn-1', read(true))).toEqual([])
  })

  it('is unknown while a comment may have been read, and takes that for neither answer', async () => {
    const { ownerComment, sendOwed, handling, view } = rig()
    ownerComment('One more thing')
    await sendOwed()
    handling.added(SESSION, 'mine', 'turn-1')
    expect(handling.ofTurn(SESSION, 'turn-1', read(null))).toBeNull()
    expect(handling.ofTurn(SESSION, 'turn-1', read(false))).toEqual(['mine'])
    // Its mark stays through the end of a turn that may not have had it.
    handling.turnEnded(SESSION, read(null))
    expect(view()).toBeDefined()
  })

  /** What takes an item's mark off, or puts another in its place, while a turn runs. */
  const UNMARKING: [string, (on: ReturnType<typeof rig>) => unknown][] = [
    [
      'the bot answered it',
      ({ store, uid, handling, remote }) => {
        store.comment(uid, 'Done as well.', AGENT, [], NOW + 1)
        return handling.botWrote(remote, uid, BOT.id)
      }
    ],
    [
      'the item was closed and seen so',
      ({ store, uid, view }) => {
        store.set(uid, { status: 'canceled', reason: 'Not needed' }, AGENT, NOW + 1)
        expect(view()).toBeUndefined()
      }
    ],
    ['its owner commented again', ({ ownerComment }) => ownerComment('And another')],
    [
      'mail of a newer comment from elsewhere came',
      ({ store, uid, sendOwed }) => {
        store.ownerComment(uid, 'And another', OWNER, [], NOW + 1)
        return sendOwed()
      }
    ]
  ]

  it.each(UNMARKING)('still count a comment they may have read once %s', async (_, unmark) => {
    const on = rig()
    const { ownerComment, sendOwed, handling, uid } = on
    handling.added(SESSION, 'mine', 'turn-1')
    const first = `msg_item_${botItemEventId(ownerComment('One more thing'))}`
    await sendOwed()
    await unmark(on)
    // Whatever the view shows by now, the turn may be about both items; only the first mail tells.
    const reads = (isRead: boolean | null) => (id: string) => (id === first ? isRead : false)
    expect(handling.ofTurn(SESSION, 'turn-1', reads(null))).toBeNull()
    expect(handling.ofTurn(SESSION, 'turn-1', reads(true))).toEqual(['mine', uid])
    expect(handling.ofTurn(SESSION, 'turn-1', reads(false))).toEqual(['mine'])
    expect(handling.ofTurn('another-chat', 'turn-1', reads(null))).toEqual([])
    // Nothing of it is left for the turn after the one that may have had it.
    handling.turnEnded(SESSION, reads(null))
    handling.added(SESSION, 'next', 'turn-2')
    expect(handling.ofTurn(SESSION, 'turn-2', reads(null))).toEqual(['next'])
  })

  describe('after one that may have read a comment whose item still waits', () => {
    async function unknownEnd() {
      const on = rig()
      on.ownerComment('One more thing')
      const owed = on.store.owedMail(0).mails[0]!
      await on.sendOwed()
      on.handling.turnEnded(SESSION, read(null))
      expect(on.view()).toBeDefined()
      return { ...on, owed }
    }

    it('are never told by its mail being read, as either turn may have done that', async () => {
      const { handling, uid, view } = await unknownEnd()
      expect(handling.ofTurn(SESSION, 'turn-2', read(null))).toBeNull()
      expect(handling.ofTurn(SESSION, 'turn-2', read(true))).toBeNull()
      // Nor is another item then known to be the only one.
      handling.added(SESSION, 'next', 'turn-2')
      expect(handling.ofTurn(SESSION, 'turn-2', read(true))).toBeNull()
      handling.added(SESSION, uid, 'turn-2')
      expect(handling.ofTurn(SESSION, 'turn-2', read(true))).toEqual(['next', uid])
      expect(view()).toBeDefined()
      handling.turnEnded(SESSION, read(true))
      expect(view()).toBeUndefined()
      expect(handling.ofTurn(SESSION, 'turn-3', read(true))).toEqual([])
    })

    it('stay so through further turns whose end tells nothing, and mail stored again', async () => {
      const { handling, owed } = await unknownEnd()
      handling.turnEnded(SESSION, read(null))
      expect(handling.ofTurn(SESSION, 'turn-3', read(true))).toBeNull()
      handling.mailed(owed, BOT, { id: mailId(owed), sessionId: SESSION })
      expect(handling.ofTurn(SESSION, 'turn-3', read(true))).toBeNull()
    })

    it('count it once handed its mail', async () => {
      const { handling, uid, owed } = await unknownEnd()
      handling.handedOver(SESSION, mailNotice(mailId(owed)))
      expect(handling.ofTurn(SESSION, 'turn-2', read(true))).toEqual([uid])
    })

    it('count it once its mail was seen unread and is read after', async () => {
      const { handling, uid } = await unknownEnd()
      expect(handling.ofTurn(SESSION, 'turn-2', read(false))).toEqual([])
      expect(handling.ofTurn(SESSION, 'turn-2', read(true))).toEqual([uid])
      // The same when the turn between them ended with it unread.
      const later = await unknownEnd()
      later.handling.turnEnded(SESSION, read(false))
      expect(later.handling.ofTurn(SESSION, 'turn-3', read(true))).toEqual([later.uid])
    })

    it("count a newer comment on that item, whoever's turn had the older one", async () => {
      const { handling, uid, owed, ownerComment, sendOwed } = await unknownEnd()
      ownerComment('And another')
      await sendOwed()
      expect(handling.ofTurn(SESSION, 'turn-2', (id) => id === mailId(owed))).toBeNull()
      expect(handling.ofTurn(SESSION, 'turn-2', read(true))).toEqual([uid])
    })
  })

  it('count a comment answered before its mail was read for the turn that takes the mail', async () => {
    const { ownerComment, sendOwed, handling, store, remote, uid } = rig()
    const eventId = ownerComment('One more thing')
    await sendOwed()
    store.comment(uid, 'Done as well.', AGENT, [], NOW + 1)
    await handling.botWrote(remote, uid, BOT.id)
    handling.turnEnded(SESSION, read(false))
    expect(handling.ofTurn(SESSION, 'turn-2', read(false))).toEqual([])
    handling.handedOver(SESSION, mailNotice(`msg_item_${botItemEventId(eventId)}`))
    expect(handling.ofTurn(SESSION, 'turn-2', read(false))).toEqual([uid])
    // It was that turn's, even should its mail be marked read only later.
    handling.turnEnded(SESSION, read(false))
    expect(handling.ofTurn(SESSION, 'turn-3', read(true))).toEqual([])
  })

  it('count every item whose comment came in one mail, read or handed over', async () => {
    const { ownerComment, handling, store, uid } = rig()
    ownerComment('One more thing')
    const [owed] = store.owedMail(0).mails
    const [change] = owed!.changes
    const both = [change!, { ...change!, item: { ...change!.item, uid: 'other' } }]
    handling.mailed({ ...owed!, changes: both }, BOT, { id: 'mail', sessionId: SESSION })
    expect(handling.ofTurn(SESSION, 'turn-1', read(true))).toEqual([uid, 'other'])
    handling.handedOver(SESSION, mailNotice('mail'))
    expect(handling.ofTurn(SESSION, 'turn-1', read(false))).toEqual([uid, 'other'])
  })

  it('forget a comment when its chat fails or everything is cleared', async () => {
    for (const end of ['failed', 'clear'] as const) {
      const { ownerComment, sendOwed, handling } = rig()
      ownerComment('One more thing')
      await sendOwed()
      handling.failed('another-chat')
      expect(handling.ofTurn(SESSION, 'turn-1', read(null))).toBeNull()
      handling[end](SESSION)
      expect(handling.ofTurn(SESSION, 'turn-1', read(null))).toEqual([])
    }
  })

  it('needs no answer for an item the turn is about anyway', async () => {
    const { ownerComment, sendOwed, handling, uid } = rig()
    ownerComment('One more thing')
    await sendOwed()
    handling.added(SESSION, uid, 'turn-1')
    expect(handling.ofTurn(SESSION, 'turn-1', read(null))).toEqual([uid])
  })
})

it('tells an unread item mail from one it cannot read', () => {
  const getMessageById = vi.fn((): { read: number } | undefined => ({ read: 0 }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only whether the mail was read is looked up.
  const read = botItemMailRead({
    getOrchestrationDb: () => ({ getMessageById })
  } as unknown as Parameters<typeof botItemMailRead>[0])
  expect(read('mail')).toBe(false)
  getMessageById.mockReturnValue({ read: 1 })
  expect(read('mail')).toBe(true)
  getMessageById.mockReturnValue(undefined)
  expect(read('mail')).toBeNull()
  getMessageById.mockImplementation(() => {
    throw new Error('locked')
  })
  expect(read('mail')).toBeNull()
})
