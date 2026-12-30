import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BotItemStart } from './bot-item-starts'
import type { BotItemLinkInput, BotItemOwnerActor } from './bot-items-input'
import { BotItemsStore } from './bot-items-store'
import { targetOfLink } from './goals/goal-target'

const OWNER: BotItemOwnerActor = { kind: 'owner' }
const PULL = 'https://github.com/acme/api/pull/41'
const LINK: BotItemLinkInput = { kind: 'pr', ref: 'acme/api#41' }

let store: BotItemsStore
beforeEach(() => {
  store = BotItemsStore.open(':memory:')
})
afterEach(() => store.dispose())

function added(
  uid: string,
  title: string,
  over: { botId?: string; links?: BotItemLinkInput[]; status?: 'planned' | 'needs_you' } = {}
): void {
  const { botId = 'docs', links = [LINK], status = 'planned' } = over
  store.add(
    {
      uid,
      ownerBotId: botId,
      chatId: 'home',
      source: { kind: 'home', title: null },
      title,
      status: 'planned',
      links
    },
    { kind: 'bot', botId, chatId: 'home' },
    10
  )
  if (status === 'needs_you') {
    store.set(
      uid,
      { status, ask: { questions: [{ prompt: 'Go ahead?', options: [] }] } },
      { kind: 'bot', botId, chatId: 'home' },
      20
    )
  }
}

const start = (over: Partial<BotItemStart> = {}): BotItemStart => ({
  uid: 'started',
  botId: 'docs',
  about: {
    title: 'Review the pull request',
    actionKind: 'suggest',
    workKind: 'review',
    assigneeBotId: null,
    target: targetOfLink(PULL),
    pages: [targetOfLink(PULL)!],
    seenAt: 100
  },
  make: {
    chatId: 'home',
    source: { kind: 'home', title: null },
    title: 'Review the pull request',
    status: 'planned'
  },
  links: [LINK],
  answer: { text: 'Go ahead', by: OWNER, requestId: 'yes-1' },
  ...over
})

/** For an item that is there and asks. */
function asking(over: Partial<BotItemStart> = {}): BotItemStart {
  const { make: _made, ...rest } = start(over)
  return rest
}

/** What its owner said on it. */
const said = (uid: string): unknown[] =>
  store
    .events(uid, 0, 50)
    .flatMap(({ kind, actor, data }) =>
      kind === 'commented' && actor.kind === 'owner' ? [data.text] : []
    )

describe('starting an item for a yes', () => {
  it('makes it under its bot, linked and answered, and once however often it is asked', () => {
    expect(store.startFor(start(), 100)).toEqual({ state: 'started' })
    expect(store.startFor(start(), 200)).toEqual({ state: 'started' })
    expect(store.get('started')).toMatchObject({ ownerBotId: 'docs', title: start().make?.title })
    expect(store.links('started')).toMatchObject([LINK])
    expect(said('started')).toEqual(['Go ahead'])
  })

  it('answers the item that asked, and links what it is about once', () => {
    added('asked', 'Review the pull request', { links: [], status: 'needs_you' })
    const ask = asking({ uid: 'asked' })
    expect(store.startFor(ask, 100)).toEqual({ state: 'started' })
    expect(store.startFor(ask, 200)).toEqual({ state: 'started' })
    expect(store.links('asked')).toMatchObject([LINK])
    expect(said('asked')).toEqual(['Go ahead'])
  })

  it('is still started when it was done before anybody noted the start', () => {
    store.startFor(start(), 100)
    store.ownerStatus({ uids: ['started'], to: 'done' }, OWNER, 150)
    added('other', 'Review pull request 41', { botId: 'api' })
    // As after a restart, which finds the yes still owed.
    expect(store.startFor(start(), 200)).toEqual({ state: 'started' })
    expect(store.get('started')).toMatchObject({ status: 'done' })
    expect(said('started')).toEqual(['Go ahead'])
  })

  it('starts nothing where an open item of any bot already does it, made since anybody looked', () => {
    added('other', 'Review pull request 41', { botId: 'api' })
    expect(store.startFor(start(), 100)).toEqual({ state: 'covered', uid: 'other' })
    expect(store.get('started')).toBeNull()

    added('asked', 'Review the pull request', { status: 'needs_you', links: [] })
    expect(store.startFor(asking({ uid: 'asked' }), 100)).toEqual({
      state: 'covered',
      uid: 'other'
    })
    expect(store.get('asked')).toMatchObject({ status: 'needs_you' })
    expect(said('asked')).toEqual([])
  })

  it('goes by what each asks for: a fix is no review, and what is known as other work is apart', () => {
    added('fix', 'Fix what fails in 41', { botId: 'api' })
    // Nor does one that says no kind of work prove anything: its owner was told of it before the yes.
    added('unsaid', 'Look at 41', { botId: 'api' })
    expect(store.startFor(start(), 100)).toEqual({ state: 'started' })
    added('look', 'Review 41 once more', { botId: 'api' })
    const second = start({ uid: 'second', answer: { ...start().answer, requestId: 'yes-2' } })
    expect(store.startFor({ ...second, apart: ['started'] }, 100)).toEqual({
      state: 'covered',
      uid: 'look'
    })
    expect(store.startFor({ ...second, apart: ['started', 'look'] }, 100)).toEqual({
      state: 'started'
    })
  })

  it('starts nothing in an item that went to another bot, closed, or was never made', () => {
    added('moved', 'Review the pull request', { botId: 'api', status: 'needs_you', links: [] })
    expect(store.startFor(asking({ uid: 'moved' }), 100)).toEqual({ state: 'moved' })
    added('closed', 'Review the pull request', { status: 'needs_you' })
    store.set(
      'closed',
      { status: 'canceled', reason: 'Not needed' },
      { kind: 'bot', botId: 'docs', chatId: 'home' },
      50
    )
    expect(store.startFor(asking({ uid: 'closed' }), 100)).toEqual({ state: 'closed' })
    expect(store.startFor(asking({ uid: 'nothing' }), 100)).toEqual({ state: 'closed' })
    expect([...said('moved'), ...said('closed')]).toEqual([])
  })
})

describe('adding an item by hand', () => {
  const add = (botId: string, over: { title?: string; actsForAccounts?: string[] } = {}) => {
    const { title = 'Review the pull request', ...rest } = over
    return store.add(
      {
        uid: `by-${botId}`,
        ownerBotId: botId,
        chatId: 'elsewhere',
        source: { kind: 'home', title: null },
        title,
        status: 'planned',
        links: [LINK],
        ...rest
      },
      { kind: 'bot', botId, chatId: 'elsewhere' },
      100
    )
  }

  it('tells of its own open item on the same by number, and of another bot’s only that it is there', () => {
    added('first', 'Review pull request 41')
    expect(add('docs')).toMatchObject({ beside: { number: store.get('first')!.number } })
    expect(add('api').beside).toEqual({ ofAnotherBot: true })
  })

  it('tells of none that is other work, or to somebody it is not all for', () => {
    added('first', 'Fix pull request 41')
    expect(add('docs').beside).toBeUndefined()
    expect(
      add('api', { title: 'Look at 41', actsForAccounts: ['account-1'] }).beside
    ).toBeUndefined()
  })
})

it('reads the open items of the people it is asked for, and no one else’s', () => {
  added('owner', 'Review pull request 41')
  store.add(
    {
      uid: 'theirs',
      ownerBotId: 'docs',
      chatId: 'home',
      source: { kind: 'home', title: null },
      title: 'Read the draft',
      status: 'planned',
      links: [LINK],
      actsForAccounts: ['account-1']
    },
    { kind: 'bot', botId: 'docs', chatId: 'home' },
    10
  )
  const uids = (actsForAccounts: string[] | null) =>
    store.openLinks({ actsForAccounts }).map(({ uid }) => uid)
  expect(uids(null)).toEqual(['owner'])
  expect(uids(['account-1'])).toEqual(['theirs'])
  expect(uids(['account-2'])).toEqual([])
})
