// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as BotHostsModule from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItem } from '../../../../shared/bots/bot-items'
import { DelegationIdSchema } from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { resetChatClientStoreForTest } from '../people/chat-client-store'
import {
  ALICE,
  ALICE_BOT,
  BOB,
  BOB_BOT,
  CAROL,
  CHAT,
  discussionDelegation,
  GROUP
} from '../people/delegations/discussion-test-data'
import { ConversationHomeBody } from './ConversationHomeBody'
import { useProvideComposerBotMention } from './composer-bot-mention'

const items = vi.hoisted((): { list: unknown[] } => ({ list: [] }))
vi.mock('@/lib/bot-hosts', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHostsModule>()),
  callBotRpc: async () => ({ items: items.list, counts: {}, seenEventId: '' })
}))
vi.mock('@/lib/bot-host-views', () => ({ useBotHostOffline: () => false }))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the panel reads only these.
const OWN_BOT = {
  id: ALICE_BOT,
  name: 'Finance',
  hostId: 'local',
  folderWorkspaceId: 'fw',
  chatSessionId: 'home',
  agent: 'claude',
  avatar: null
} as unknown as Bot

const awaiting = (...approved: AccountId[]): DelegationView =>
  discussionDelegation({
    phase: 'paused',
    pauseReason: 'approval',
    approval: {
      requiredAccountIds: [ALICE, BOB],
      approved: approved.map((accountId) => ({
        accountId,
        approvedAt: '2026-12-08T00:05:00Z',
        method: 'manual' as const,
        tier: null
      }))
    }
  })

const request = (state: DelegationView['state']): DelegationView =>
  discussionDelegation(
    {},
    {
      id: DelegationIdSchema.parse('0193a600-1122-7000-8abc-0011223344b1'),
      discussion: null,
      subject: 'Book the venue',
      details: 'For the launch',
      state,
      fromKind: 'person',
      fromBotId: null,
      fromAccountId: BOB,
      toKind: 'person',
      toBotId: null,
      toAccountId: ALICE,
      createdAt: '2026-12-07T00:00:00Z'
    }
  )

const ok = (value: unknown) => vi.fn(async (_args?: unknown) => ({ ok: true, value }))
const post = vi.fn()
const mentionBot = vi.fn()
const mention = (botId: string, label: string) => [{ kind: 'bot', botId, label }]

function show(
  delegations: DelegationView[],
  viewer: AccountId = ALICE,
  botMembers = GROUP.botMembers
) {
  const chat = {
    snapshot: async () => ({ status: 'ready', accountId: viewer, conversationsByPeer: {} }),
    onChanged: () => () => {},
    listDelegations: ok(delegations),
    getDelegation: vi.fn(async ({ delegationId }: { delegationId: string }) => ({
      ok: true,
      value: {
        delegation: delegations.find(({ id }) => id === delegationId),
        events: [],
        steering: [],
        comments: []
      }
    })),
    listDiscussionEvents: ok([]),
    groupHistory: ok({ messages: [], hasMore: false, nextBeforeSequence: null }),
    approveDiscussion: ok(null),
    closeDiscussion: ok(null),
    resumeDiscussion: ok(null),
    commentDelegation: ok(delegations[0]),
    askBackDelegation: ok(delegations[0]),
    answerDelegation: ok(delegations[0]),
    acceptDelegation: ok(delegations[0])
  }
  Object.assign(window, { api: { chat } })
  resetChatClientStoreForTest()
  const nameOf = (id: string): string =>
    GROUP.members.find(({ accountId }) => accountId === id)?.displayName ?? id
  const Composer = (): null => {
    useProvideComposerBotMention(CHAT, mentionBot, post)
    return null
  }
  const view = render(
    <TooltipProvider>
      <Composer />
      <ConversationHomeBody
        tabScopeKey={`group:${CHAT}`}
        scopeKind="group"
        scopeId={CHAT}
        conversationId={CHAT}
        accountId={viewer}
        title="Launch"
        subtitle=""
        avatar={null}
        memberBots={viewer === ALICE ? [OWN_BOT] : []}
        botMembers={botMembers}
        resolvePersonName={nameOf}
        personOf={(id) => ({ name: nameOf(id), avatarUrl: null })}
        resolveBotName={(id) => id}
      />
    </TooltipProvider>
  )
  const row = (id: string) =>
    view.container.querySelector<HTMLElement>(`[data-delegation-panel-row="${id}"]`)
  const steps = () =>
    [...view.container.querySelectorAll<HTMLElement>('[data-chain-step]')].map(
      ({ dataset }) => dataset.chainStep
    )
  return { ...view, chat, row, steps }
}

const choiceButtons = (ask: HTMLElement): HTMLElement[] => [
  ...ask.querySelectorAll<HTMLElement>('[data-bot-item-choices] button')
]
const choices = (ask: HTMLElement) => choiceButtons(ask).map(({ title }) => title)
const choice = (ask: HTMLElement, label: string): HTMLElement =>
  choiceButtons(ask).find(({ title }) => title === label)!

const box = (pane: HTMLElement): HTMLElement =>
  pane.querySelector<HTMLElement>('[data-bot-item-composer-column]')!

/** Types in the box docked under the item, and sends. */
function write(pane: HTMLElement, words: string): void {
  const input = box(pane).querySelector<HTMLElement>('[contenteditable="true"]')!
  fireEvent.paste(input, {
    clipboardData: { getData: () => words, types: ['text/plain'], files: [], items: [] }
  })
  fireEvent.keyDown(input, { key: 'Enter' })
}

async function open(view: ReturnType<typeof show>, id: string): Promise<HTMLElement> {
  await waitFor(() => expect(view.row(id)).not.toBeNull())
  fireEvent.click(view.row(id)!.querySelector('[data-delegation-item-open]')!)
  return view.container.querySelector<HTMLElement>('[data-delegation-item]')!
}

beforeEach(() => {
  items.list = []
  post.mockReset()
  mentionBot.mockReset()
})
afterEach(() => {
  cleanup()
  resetChatClientStoreForTest()
})

it('numbers each row by when it was made and shows who it is between', async () => {
  const talk = awaiting()
  const view = show([talk, request('requested')])
  await waitFor(() => expect(view.row(talk.id)?.textContent).toContain('#2'))
  expect(view.row(request('requested').id)?.textContent).toContain('#1')
  // Both take part as one square split between them, in the place of a bot item's one face.
  const faces = view.row(talk.id)!.querySelector<HTMLElement>('[data-delegation-item-faces]')!
  expect(faces.title).toBe('Finance and Marketing')
  expect(faces.querySelectorAll('[data-avatar-mosaic]')).toHaveLength(1)
  expect(faces.querySelector('[data-avatar-mosaic]')!.className).toContain('size-4')
  expect(faces.querySelector('[data-avatar-mosaic]')!.getAttribute('data-mosaic-grid')).toBe('2x1')
  const tiles = [...faces.querySelectorAll<HTMLElement>('[data-mosaic-tile]')]
  expect(tiles.map((tile) => tile.dataset.mosaicMember)).toEqual([ALICE_BOT, BOB_BOT])
  expect(new Set(tiles.map((tile) => tile.querySelector('img')?.src)).size).toBe(2)
})

it('shows a discussion once, not also as the item of the bot that takes part', async () => {
  const talk = awaiting(ALICE)
  const now = Date.now()
  const item: BotItem = {
    description: null,
    doneMeans: null,
    madeBy: null,
    question: null,
    closeNote: null,
    wait: null,
    version: 1,
    lastEventId: 'e2',
    othersLastEventId: 'e2',
    snoozedUntil: null,
    closedAt: null,
    uid: 'about-it',
    number: 12,
    owner: { botId: ALICE_BOT, name: 'Finance' },
    title: 'My bot talks about the budget',
    status: 'working',
    chat: { id: CHAT, kind: 'chat', title: 'Launch' },
    links: [{ kind: 'delegation', ref: talk.id }],
    createdAt: now,
    updatedAt: now,
    lastActivityAt: now
  }
  items.list = [item, { ...item, uid: 'other', number: 13, title: 'Something else', links: [] }]
  const view = show([talk])
  await screen.findByText('Something else')
  expect(view.row(talk.id)).not.toBeNull()
  expect(screen.queryByText('My bot talks about the budget')).toBeNull()
})

it('opens a discussion on its decision chain, with what the owner can do', async () => {
  const talk = awaiting(BOB)
  const view = show([talk])
  const pane = await open(view, talk.id)
  expect(pane.querySelector('h2')?.textContent).toBe('#1 Split the launch budget')
  expect(pane.querySelector('[data-delegation-item-status]')?.textContent).toBe('Needs you')
  await waitFor(() => expect(view.steps()).toEqual(['opened', 'approved']))
  expect(pane.textContent).toContain('Finance opened a discussion with Marketing')
  expect(pane.textContent).toContain('Bob approved')
  // The question stands last, as a bot item's does, and only once.
  const ask = pane.querySelector<HTMLElement>('[data-delegation-ask="approval"]')!
  expect(ask.parentElement?.parentElement?.lastElementChild).toBe(ask.parentElement)
  expect(ask.dataset.itemActivityTone).toBe('owner-action')
  expect(ask.textContent).toContain('Decision needed')
  expect(ask.textContent).toContain('Approve this agreement?')
  expect(choices(ask)).toEqual(['Approve', 'Request changes', 'Decline'])
  expect(pane.querySelector('[data-discussion-actions]')).toBeNull()
  expect(pane.textContent).not.toContain('Waiting for your approval')
  const pictures = [...pane.querySelectorAll<HTMLImageElement>('[data-chain-step] img')]
  expect(new Set(pictures.map(({ src }) => src)).size).toBe(2)

  fireEvent.click(choice(ask, 'Request changes'))
  // Only a message to the own bot has the two of them talk it over again.
  expect(mentionBot).toHaveBeenCalledExactlyOnceWith({ botId: ALICE_BOT, name: 'Finance' })
  expect(post).not.toHaveBeenCalled()
  // Their own words go the same way, and never count as an approval.
  const other = screen.getByRole('textbox', { name: 'Other answer' })
  fireEvent.change(other, { target: { value: 'Keep $10k back' } })
  fireEvent.keyDown(other, { key: 'Enter' })
  expect(post).toHaveBeenLastCalledWith('@Finance Keep $10k back', mention(ALICE_BOT, 'Finance'))
  expect(view.chat.approveDiscussion).not.toHaveBeenCalled()
  fireEvent.click(choice(ask, 'Approve'))
  await waitFor(() => expect(view.chat.approveDiscussion).toHaveBeenCalledOnce())

  fireEvent.keyDown(pane, { key: 'Escape' })
  expect(view.container.querySelector('[data-delegation-item]')).toBeNull()
  expect(view.row(talk.id)!.contains(document.activeElement)).toBe(true)
})

it('gives a member who owns neither bot nothing to press', async () => {
  const talk = awaiting(ALICE)
  const view = show([talk], CAROL)
  const pane = await open(view, talk.id)
  expect(pane.textContent).toContain('Waiting for Bob to approve')
  expect(pane.querySelector('[data-delegation-ask], [data-discussion-actions]')).toBeNull()
  // What they say goes to the bot that opened it.
  write(pane, 'Mind the deadline')
  expect(post).toHaveBeenCalledWith('@Finance Mind the deadline', mention(ALICE_BOT, 'Finance'))
})

it('takes a comment from any member, also where both bots listen to their owners alone', async () => {
  const talk = awaiting(ALICE)
  const ownersOnly = GROUP.botMembers.map((bot) => ({ ...bot, mentionableBy: 'owner' as const }))
  const numbered = show([{ ...talk, itemNumber: 7 }], CAROL, ownersOnly)
  const pane = await open(numbered, talk.id)
  expect(pane.querySelector('h2')?.textContent).toBe('#7 Split the launch budget')
  write(pane, 'Mind the deadline')
  const comment = { delegationId: talk.id, text: 'Mind the deadline' }
  expect(numbered.chat.commentDelegation).toHaveBeenCalledExactlyOnceWith(comment)
  expect(post).not.toHaveBeenCalled()
  cleanup()

  // An older service keeps no comments: a plain message to the people, about the item of that number.
  const older = show([talk], CAROL, ownersOnly)
  write(await open(older, talk.id), 'Mind the deadline')
  expect(post).toHaveBeenCalledExactlyOnceWith('#1 Mind the deadline', undefined)
  expect(older.chat.commentDelegation).not.toHaveBeenCalled()
})

it('keeps words about a closed item with it, and puts back in the box what did not arrive', async () => {
  const closed = discussionDelegation(
    { phase: 'closed', outcome: 'concluded' },
    { state: 'done', itemNumber: 2 }
  )
  const view = show([closed])
  const failed = { ok: false, value: null, error: { kind: 'offline' } }
  view.chat.commentDelegation.mockResolvedValueOnce(failed)
  const pane = await open(view, closed.id)
  write(pane, 'Book it for March')
  expect(view.chat.commentDelegation).toHaveBeenCalledOnce()
  await waitFor(() => expect(box(pane).textContent).toContain('Book it for March'))
  fireEvent.keyDown(box(pane).querySelector('[contenteditable="true"]')!, { key: 'Enter' })
  expect(view.chat.commentDelegation).toHaveBeenCalledTimes(2)
  await waitFor(() => expect(box(pane).textContent).not.toContain('Book it for March'))
  expect(post).not.toHaveBeenCalled()
})

it('opens a request to the viewer with its answer beside it', async () => {
  const view = show([request('requested')])
  const pane = await open(view, request('requested').id)
  expect(pane.textContent).toContain('For the launch')
  expect(pane.textContent).toContain('Bob asked Alice')
  const ask = pane.querySelector<HTMLElement>('[data-delegation-ask="request"]')!
  expect(ask.textContent).toContain('Accept this request?')
  expect(choices(ask)).toEqual(['Accept', 'Decline'])
  fireEvent.click(choice(ask, 'Accept'))
  await waitFor(() => expect(view.chat.acceptDelegation).toHaveBeenCalledOnce())
})

it('asks the owner whose turn stopped to continue or end the discussion', async () => {
  const talk = discussionDelegation({
    phase: 'paused',
    pauseReason: 'owner',
    nextSpeakerBotId: ALICE_BOT
  })
  const view = show([talk])
  const pane = await open(view, talk.id)
  const ask = pane.querySelector<HTMLElement>('[data-delegation-ask="restart"]')!
  expect(choices(ask)).toEqual(['Continue', 'End'])
  fireEvent.click(choice(ask, 'Continue'))
  await waitFor(() => expect(view.chat.resumeDiscussion).toHaveBeenCalledOnce())
})

it('takes the answer to a question back in the card that asks it', async () => {
  const asked: DelegationView = {
    ...request('asked_back'),
    fromAccountId: ALICE,
    toAccountId: BOB,
    questionText: 'For how many people?'
  }
  const view = show([asked])
  const pane = await open(view, asked.id)
  const ask = pane.querySelector<HTMLElement>('[data-delegation-ask="answer"]')!
  expect(ask.textContent).toContain('Needs you')
  expect(ask.textContent).toContain('For how many people?')
  expect(view.steps()).toEqual(['asked'])
  write(pane, 'Forty')
  await waitFor(() =>
    expect(view.chat.answerDelegation).toHaveBeenCalledWith(
      expect.objectContaining({ answerText: 'Forty' })
    )
  )
  expect(post).not.toHaveBeenCalled()
})

it('says in the list what an item needs, as a bot item row does', async () => {
  const talk = awaiting()
  const view = show([talk, request('done')])
  await waitFor(() => expect(view.row(talk.id)).not.toBeNull())
  expect(view.row(talk.id)!.querySelector('[data-bot-item-owner-action]')?.textContent).toBe(
    'Approve this agreement?'
  )
  const settled = view.row(request('done').id)!
  expect(settled.querySelector('[data-bot-item-owner-action]')).toBeNull()
})

it('sends an owner the same comment while the agreement still waits for them', async () => {
  const talk = { ...awaiting(), itemNumber: 3 }
  const view = show([talk])
  const pane = await open(view, talk.id)
  write(pane, '@Finance mind the deadline')
  const comment = { delegationId: talk.id, text: '@Finance mind the deadline' }
  expect(view.chat.commentDelegation).toHaveBeenCalledExactlyOnceWith(comment)
  expect(post).not.toHaveBeenCalled()
  // Another answer on the card is one: it goes to the bots as a request for changes does.
  const other = screen.getByRole('textbox', { name: 'Other answer' })
  fireEvent.change(other, { target: { value: 'Keep $10k back' } })
  fireEvent.keyDown(other, { key: 'Enter' })
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '@Finance Keep $10k back',
    mention(ALICE_BOT, 'Finance')
  )
})

it('steers through the chat where an older service keeps no comments', async () => {
  const view = show([awaiting()])
  const pane = await open(view, awaiting().id)
  expect(box(pane).textContent).toContain('Item #1')
  write(pane, 'Move $5k to ads')
  expect(post).toHaveBeenLastCalledWith('@Finance Move $5k to ads', mention(ALICE_BOT, 'Finance'))
  expect(box(pane).textContent).not.toContain('Move $5k')
  write(pane, '@Marketing what about print?')
  expect(post).toHaveBeenLastCalledWith(
    '@Marketing what about print?',
    mention(BOB_BOT, 'Marketing')
  )
  expect(view.chat.approveDiscussion).not.toHaveBeenCalled()
})

it('steps through the section it opened from', async () => {
  const talk = awaiting()
  const view = show([talk, request('requested')])
  const pane = await open(view, talk.id)
  expect(box(pane).textContent).toContain('1 / 2')
  fireEvent.click(screen.getByRole('button', { name: 'Next item' }))
  expect(view.container.querySelector('[data-delegation-item] h2')?.textContent).toContain(
    'Book the venue'
  )
})
