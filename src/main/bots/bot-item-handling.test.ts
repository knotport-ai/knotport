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
