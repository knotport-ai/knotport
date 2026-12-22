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
      approved: approved.map((accountId) => ({ accountId, approvedAt: '2026-12-08T00:05:00Z' }))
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
const mentionBot = vi.fn()

function show(delegations: DelegationView[], viewer: AccountId = ALICE) {
  const chat = {
    snapshot: async () => ({ status: 'ready', accountId: viewer, conversationsByPeer: {} }),
    onChanged: () => () => {},
    listDelegations: ok(delegations),
    getDelegation: vi.fn(async ({ delegationId }: { delegationId: string }) => ({
      ok: true,
      value: {
        delegation: delegations.find(({ id }) => id === delegationId),
        events: [],
        steering: []
      }
    })),
    listDiscussionEvents: ok([]),
    groupHistory: ok({ messages: [], hasMore: false, nextBeforeSequence: null }),
    approveDiscussion: ok(null),
    closeDiscussion: ok(null),
    resumeDiscussion: ok(null),
    askBackDelegation: ok(delegations[0]),
    answerDelegation: ok(delegations[0]),
    acceptDelegation: ok(delegations[0])
  }
  Object.assign(window, { api: { chat } })
  resetChatClientStoreForTest()
  const nameOf = (id: string): string =>
    GROUP.members.find(({ accountId }) => accountId === id)?.displayName ?? id
  const Composer = (): null => {
    useProvideComposerBotMention(CHAT, mentionBot)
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
        botMembers={GROUP.botMembers}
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

async function open(view: ReturnType<typeof show>, id: string): Promise<HTMLElement> {
  await waitFor(() => expect(view.row(id)).not.toBeNull())
  fireEvent.click(view.row(id)!.querySelector('[data-delegation-item-open]')!)
  return view.container.querySelector<HTMLElement>('[data-delegation-item]')!
}

beforeEach(() => {
  items.list = []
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
  const faces = view.row(talk.id)!.querySelectorAll<HTMLElement>('[data-participant]')
  expect([...faces].map(({ title }) => title)).toEqual(['Finance', 'Marketing'])
  expect(new Set([...faces].map((face) => face.querySelector('img')?.src)).size).toBe(2)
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
  expect(mentionBot).toHaveBeenCalledWith({ botId: ALICE_BOT, name: 'Finance' })
  // Their own words go the same way, and never count as an approval.
  const other = screen.getByRole('textbox', { name: 'Other answer' })
  fireEvent.change(other, { target: { value: 'Keep $10k back' } })
  fireEvent.keyDown(other, { key: 'Enter' })
  expect(mentionBot).toHaveBeenLastCalledWith({
    botId: ALICE_BOT,
    name: 'Finance',
    words: 'Keep $10k back'
  })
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
  expect([...pane.querySelectorAll('button')].map(({ textContent }) => textContent)).toEqual([])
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
  fireEvent.change(screen.getByRole('textbox', { name: 'Your answer…' }), {
    target: { value: 'Forty' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
  await waitFor(() => expect(view.chat.answerDelegation).toHaveBeenCalledOnce())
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
