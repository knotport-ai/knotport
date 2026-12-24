// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as BotHostsModule from '@/lib/bot-hosts'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { DiscussionTimelineView } from '../../../../../shared/conversations/discussion-timeline'
import type { AccountId } from '../../../../../shared/conversations/people'
import { resetChatClientStoreForTest } from '../../people/chat-client-store'
import { ALICE, BOB, CAROL, CHAT, GROUP } from '../../people/delegations/discussion-test-data'
import {
  discussionRev2,
  DRAFT_TEXT,
  finalDraft,
  openQuestion,
  timelineView
} from '../../people/delegations/discussion-test-data-rev2'
import { useProvideComposerBotMention } from '../composer-bot-mention'
import { ConversationHomeBody } from '../ConversationHomeBody'

vi.mock('@/lib/bot-hosts', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHostsModule>()),
  callBotRpc: async () => ({ items: [], counts: {}, seenEventId: '' })
}))
vi.mock('@/lib/bot-host-views', () => ({ useBotHostOffline: () => false }))
const toast = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: Object.assign(toast, { error: vi.fn() }) }))

const ok = (value: unknown) => vi.fn(async (_args?: unknown) => ({ ok: true, value }))
const refused = (discussionCode: string) =>
  vi.fn(async (_args?: unknown) => ({
    ok: false,
    error: { kind: 'refused', reason: 'rejected', discussionCode }
  }))

async function open(
  delegation: DelegationView,
  timeline: DiscussionTimelineView,
  { viewer = ALICE, api = {} }: { viewer?: AccountId; api?: Record<string, unknown> } = {}
) {
  let changed: (event: unknown) => void = () => undefined
  const chat = {
    snapshot: async () => ({ status: 'ready', accountId: viewer, conversationsByPeer: {} }),
    onChanged: (listener: (event: unknown) => void) => {
      changed = listener
      return () => undefined
    },
    listDelegations: ok([delegation]),
    getDelegation: ok({ delegation, events: [], steering: [], comments: [] }),
    listDiscussionEvents: ok([]),
    groupHistory: ok({ messages: [], hasMore: false, nextBeforeSequence: null }),
    discussionTimeline: ok({ ...timeline, delegation }),
    approveDiscussion: ok(delegation),
    decideDiscussion: ok(delegation),
    answerDiscussionQuestion: ok(delegation),
    writeDiscussionTurn: ok(null),
    handBackDiscussion: ok(delegation),
    pauseDiscussion: ok(delegation),
    setDiscussionSignoff: ok({
      effective: { tier: 'full_access', source: 'pair' },
      policy: null,
      applied: []
    }),
    deleteSignoffPolicy: ok({
      effective: { tier: 'ask_every_time', source: 'default' },
      policy: null,
      applied: []
    }),
    ...api
  }
  Object.assign(window, { api: { chat } })
  resetChatClientStoreForTest()
  const nameOf = (id: string): string =>
    GROUP.members.find(({ accountId }) => accountId === id)?.displayName ?? id
  const Composer = (): null => {
    useProvideComposerBotMention(CHAT, vi.fn(), vi.fn())
    return null
  }
  const { container } = render(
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
        memberBots={[]}
        botMembers={GROUP.botMembers}
        resolvePersonName={nameOf}
        personOf={(id) => ({ name: nameOf(id), avatarUrl: null })}
        resolveBotName={(id) => id}
      />
    </TooltipProvider>
  )
  const row = await waitFor(() => {
    const found = container.querySelector('[data-delegation-item-open]')
    expect(found).not.toBeNull()
    return found!
  })
  fireEvent.click(row)
  const pane = container.querySelector<HTMLElement>('[data-discussion-timeline]')!
  expect(pane).not.toBeNull()
  await waitFor(() => expect(pane.querySelector('[data-discussion-round]')).not.toBeNull())
  return { pane, chat, change: (event: unknown) => changed(event) }
}

const approval = (approved: { accountId: string; method: 'manual' | 'automatic' }[] = []) => ({
  requiredAccountIds: [ALICE, BOB],
  approved: approved.map((entry) => ({
    ...entry,
    approvedAt: null,
    tier: entry.method === 'automatic' ? 'full_access' : null
  })),
  pendingAccountIds: [ALICE, BOB].filter(
    (id) => !approved.some(({ accountId }) => accountId === id)
  ),
  finalDraftVersion: 2,
  finalDraftSha256: 'a'.repeat(64)
})
const awaitingApproval = (approved?: Parameters<typeof approval>[0]) =>
  discussionRev2({
    phase: 'paused',
    pauseReason: 'approval',
    finalDraft: finalDraft(),
    approval: approval(approved)
  })
const deciding = timelineView({
  finalDraft: finalDraft(),
  viewer: {
    pendingSignoff: true,
    actions: ['approve', 'request_changes', 'decline', 'stop', 'take_over']
  }
})

beforeEach(() => toast.mockReset())
afterEach(() => {
  cleanup()
  resetChatClientStoreForTest()
})

it('names the discussion by who started it and shows the round it is in', async () => {
  const { pane } = await open(discussionRev2(), timelineView())
  expect(pane.textContent).toContain("Discussion with Bob's Marketing")
  expect(pane.textContent).not.toContain('Handoff')
  expect(pane.querySelector('[data-discussion-status]')?.textContent).toBe('Active · Round 2 of 6')
  // The newest round is open, the one before it a line that opens.
  expect(pane.textContent).toContain('Then 40% it is.')
  expect(pane.textContent).toContain('Marketing asks for more')
  expect(pane.textContent).not.toContain('We need 40%.')
  fireEvent.click(screen.getByRole('button', { name: /Round 1/ }))
  expect(pane.textContent).toContain('We need 40%.')
})

it("reads as the initiator's discussion on the other side, with no sign-off for an onlooker", async () => {
  const invitee = await open(discussionRev2(), timelineView({ viewer: { accountId: BOB } }), {
    viewer: BOB
  })
  expect(invitee.pane.textContent).toContain("Discussion from Alice's Finance")
  cleanup()
  const onlooker = await open(
    discussionRev2(),
    timelineView({ viewer: { accountId: CAROL, isParty: false, signoff: null, actions: [] } }),
    { viewer: CAROL }
  )
  expect(onlooker.pane.textContent).toContain('Discussion between Finance and Marketing')
  expect(onlooker.pane.querySelector('[data-discussion-signoff]')).toBeNull()
  expect(onlooker.pane.querySelector('[data-discussion-more]')).toBeNull()
})

it('shows the draft character for character and signs exactly that version', async () => {
  const { pane, chat } = await open(awaitingApproval(), deciding)
  expect(pane.querySelector('[data-final-draft-text]')?.textContent).toBe(DRAFT_TEXT)
  fireEvent.click(within(pane).getByRole('button', { name: 'Approve' }))
  await waitFor(() =>
    expect(chat.approveDiscussion).toHaveBeenCalledWith(
      expect.objectContaining({ finalDraftSha256: 'a'.repeat(64), finalDraftVersion: 2 })
    )
  )
})

it('reads the draft again when it changed before the approval arrived', async () => {
  const { pane, chat } = await open(awaitingApproval(), deciding, {
    api: { approveDiscussion: refused('DISCUSSION_DRAFT_CHANGED') }
  })
  const reads = chat.discussionTimeline.mock.calls.length
  chat.discussionTimeline.mockResolvedValue({
    ok: true,
    value: {
      ...deciding,
      finalDraft: finalDraft({ version: 3, sha256: 'b'.repeat(64), text: 'A newer draft.' }),
      delegation: awaitingApproval()
    }
  })
  fireEvent.click(within(pane).getByRole('button', { name: 'Approve' }))
  await waitFor(() =>
    expect(pane.querySelector('[data-final-draft-text]')?.textContent).toBe('A newer draft.')
  )
  expect(chat.discussionTimeline.mock.calls.length).toBeGreaterThan(reads)
  expect(toast).toHaveBeenCalledWith(expect.stringContaining('The draft changed'))
})

it('says who confirmed by tier and who by hand', async () => {
  const { pane } = await open(
    awaitingApproval([
      { accountId: BOB, method: 'automatic' },
      { accountId: ALICE, method: 'manual' }
    ]),
    deciding
  )
  expect(pane.textContent).toContain('Confirmed for Bob automatically · Full access')
  expect(pane.textContent).toContain('Approved by Alice')
})

it('asks for changes with an optional note', async () => {
  const { pane, chat } = await open(awaitingApproval(), deciding)
  fireEvent.click(within(pane).getByRole('button', { name: 'Request changes' }))
  const note = within(pane).getByLabelText('What to change')
  fireEvent.change(note, { target: { value: 'Name the date' } })
  fireEvent.keyDown(note, { key: 'Enter' })
  await waitFor(() =>
    expect(chat.decideDiscussion).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'request-changes', note: 'Name the date' })
    )
  )
})

it('answers a question in place', async () => {
  const delegation = discussionRev2({
    phase: 'paused',
    pauseReason: 'question',
    questionCounts: { open: 1, answered: 0, openForAccountIds: [ALICE] }
  })
  const { pane, chat } = await open(
    delegation,
    timelineView({
      questions: [openQuestion()],
      viewer: { questionsForYou: ['q1'], actions: ['answer_question', 'stop'] }
    })
  )
  expect(pane.querySelector('[data-discussion-status]')?.textContent).toBe(
    'Needs you · 1 question · Round 2 of 6'
  )
  const answer = within(pane).getByLabelText('Your answer')
  fireEvent.change(answer, { target: { value: '100k' } })
  fireEvent.keyDown(answer, { key: 'Enter' })
  await waitFor(() =>
    expect(chat.answerDiscussionQuestion).toHaveBeenCalledWith({
      delegationId: delegation.id,
      questionId: 'q1',
      answer: '100k'
    })
  )
})

it('offers the three sign-off tiers, says what Full access is not, and applies at once', async () => {
  const user = userEvent.setup()
  const { pane, chat } = await open(awaitingApproval(), deciding)
  const reads = chat.discussionTimeline.mock.calls.length
  await user.click(pane.querySelector('[data-discussion-signoff]')!)
  const menu = await screen.findByRole('menu')
  expect(
    [...menu.querySelectorAll<HTMLElement>('[data-signoff-tier]')].map(
      ({ dataset }) => dataset.signoffTier
    )
  ).toEqual(['ask_every_time', 'ask_on_key_actions', 'full_access'])
  expect(menu.textContent).toContain(
    "Approves every final draft for you. It doesn't change what this Bot may do on your computer."
  )
  await user.click(menu.querySelector('[data-signoff-tier="full_access"]')!)
  expect(chat.setDiscussionSignoff).toHaveBeenCalledWith(
    expect.objectContaining({ tier: 'full_access', scope: 'pair' })
  )
  await waitFor(() =>
    expect(
      pane.querySelector<HTMLElement>('[data-discussion-signoff]')?.dataset.discussionSignoff
    ).toBe('full_access')
  )
  // The switch may have confirmed this very draft.
  expect(chat.discussionTimeline.mock.calls.length).toBeGreaterThan(reads)
})

it('drops the setting of this chat to follow the one for the person', async () => {
  const user = userEvent.setup()
  const { pane, chat } = await open(
    discussionRev2(),
    timelineView({ viewer: { signoff: { tier: 'full_access', source: 'conversation' } } })
  )
  await user.click(pane.querySelector('[data-discussion-signoff]')!)
  const menu = await screen.findByRole('menu')
  await user.click(menu.querySelector('[data-signoff-scope="pair"]')!)
  expect(chat.deleteSignoffPolicy).toHaveBeenCalledWith(
    expect.objectContaining({ peerAccountId: BOB, conversationId: CHAT })
  )
})

it('reads the timeline again when a tier changed on another device', async () => {
  const { chat, change } = await open(discussionRev2(), timelineView())
  const reads = chat.discussionTimeline.mock.calls.length
  change({
    snapshot: {
      status: 'ready',
      accountId: ALICE,
      conversationsByPeer: {},
      signoffPolicyRevision: 1
    },
    touchedConversationIds: []
  })
  await waitFor(() => expect(chat.discussionTimeline.mock.calls.length).toBeGreaterThan(reads))
})

it('writes the turn itself after taking over, and hands back', async () => {
  const { pane, chat } = await open(
    discussionRev2({ awaitingPersonAccountId: ALICE, takenOverAccountIds: [ALICE] }),
    timelineView({ viewer: { takenOver: true, actions: ['hand_back', 'stop'] } })
  )
  expect(pane.querySelector('[data-discussion-status]')?.textContent).toContain('your turn')
  const input = pane.querySelector<HTMLElement>('[contenteditable="true"]')!
  fireEvent.paste(input, {
    clipboardData: {
      getData: () => 'We can start in May.',
      types: ['text/plain'],
      files: [],
      items: []
    }
  })
  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() =>
    expect(chat.writeDiscussionTurn).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'We can start in May.' })
    )
  )
  fireEvent.click(within(pane).getByRole('button', { name: 'Hand back' }))
  await waitFor(() => expect(chat.handBackDiscussion).toHaveBeenCalled())
})
