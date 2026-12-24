// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { UnifiedGroupChatView } from '@/components/bots/UnifiedGroupChat'
import { extractUnifiedGroupRailItems } from '@/components/bots/rail/group-message-rail-items'
import { filterAgentRunsForThread } from '@/components/conversations/message-actions/message-quote-model'
import { buildConversationTranscriptSlots } from '@/lib/list-interaction/chat-transcript-window/conversation-transcript-slots'
import { computeHydratedThreadsFromMessages } from '@/store/slices/ui/conversation-threads-hydration'
import { DelegationIdSchema } from '../../../../../shared/conversations/chat-view'
import type { ContactView } from '../people-view-model'
import { ContactChatTranscriptMessages } from '../ContactChatTranscriptMessages'
import { ContactChatDelegationRow } from '../ContactChatDelegationRow'
import { buildDiscussionLookup } from './discussion-of-message'
import {
  ALICE,
  ALICE_BOT,
  BOB,
  BOB_BOT,
  CHAT,
  chatMessage,
  discussionDelegation,
  GROUP,
  ORIGIN,
  turnMessage
} from './discussion-test-data'

vi.mock('@/lib/bot-catalog', () => ({ useBots: () => [], readBots: () => [] }))
vi.mock('@/lib/bot-group-list', () => ({ useBotGroups: () => [] }))
vi.mock('@/components/bots/use-unified-groups', () => ({
  useUnifiedGroups: () => ({ accountId: null, groups: [] })
}))

const turns = [1, 2, 3].map((turn) => turnMessage(turn))
const after = chatMessage(8, 'Morning all', { senderId: ALICE })
const messages = [ORIGIN, ...turns, after]
const delegation = discussionDelegation({
  turnCount: 3,
  nextSpeakerBotId: ALICE_BOT,
  lastTurnMessageId: turns[2]!.serverId
})

beforeEach(() => {
  Object.assign(window, { api: {} })
})
afterEach(cleanup)

function showGroup(delegations = [delegation], shown = messages) {
  return render(
    <TooltipProvider>
      <UnifiedGroupChatView
        group={GROUP}
        accountId={ALICE}
        messages={shown}
        localBots={[]}
        delegations={delegations}
        activeRuns={[
          {
            runId: 'run-1',
            botId: BOB_BOT,
            ownerAccountId: BOB,
            triggerMessageId: ORIGIN.serverId!,
            state: 'working',
            stepLabel: 'Reading the brief',
            startedAt: 1
          }
        ]}
        onSend={vi.fn()}
        onRetry={vi.fn()}
        onDiscard={vi.fn()}
        onManageMembers={vi.fn()}
      />
    </TooltipProvider>
  )
}

it('shows a group one card and none of its turns, runs or thread tabs', () => {
  const { container } = showGroup()
  expect(container.querySelectorAll('[data-inline-discussion]')).toHaveLength(1)
  expect(container.querySelector(`[data-contact-message="${ORIGIN.clientId}"]`)).toBeTruthy()
  for (const { body } of turns) {
    expect(screen.queryByText(body)).toBeNull()
  }
  expect(screen.getByText('Morning all')).toBeTruthy()
  expect(container.querySelector('[data-anchored-agent-runs]')).toBeNull()
})

it('numbers the card as the items panel does: the service first, else the order they were made', () => {
  const older = discussionDelegation(
    {},
    {
      id: DelegationIdSchema.parse('0193a600-1122-7000-8abc-0011223344b1'),
      originMessageId: chatMessage(20, '').serverId!,
      createdAt: '2026-12-07T00:00:00Z'
    }
  )
  const number = (container: HTMLElement) =>
    container.querySelector('[data-discussion-number]')?.textContent
  expect(number(showGroup([delegation, older]).container)).toBe('#2')
  cleanup()
  expect(number(showGroup([{ ...delegation, itemNumber: 9 }, older]).container)).toBe('#9')
})

it('shows the reply that follows an agreement as an ordinary message of that bot', () => {
  const outcome = chatMessage(9, 'Finance keeps 60k.', {
    senderKind: 'bot',
    senderBotId: BOB_BOT,
    kind: 'bot_reply',
    metadata: { discussion_outcome: { id: delegation.id, status: 'agreed' } }
  })
  const { container } = showGroup([delegation], [ORIGIN, ...turns, outcome])
  const row = container.querySelector(`[data-contact-message="${outcome.clientId}"]`)!
  expect(row.textContent).toContain('Marketing')
  expect(row.textContent).toContain('Finance keeps 60k.')
  expect(row.closest('[data-inline-discussion]')).toBeNull()
})

const report = chatMessage(9, 'Finance keeps 60k and marketing runs the event.', {
  senderId: ALICE,
  senderKind: 'bot',
  senderBotId: ALICE_BOT,
  kind: 'bot_reply',
  metadata: { discussion_outcome: { id: delegation.id, status: 'agreed' } }
})
const approval = {
  requiredAccountIds: [ALICE, BOB],
  approved: [ALICE, BOB].map((accountId) => ({
    accountId,
    approvedAt: null,
    method: 'manual' as const,
    tier: null
  }))
}

it('folds the card to one line once the opening bot has reported the agreement', () => {
  const closed = discussionDelegation(
    {
      phase: 'closed',
      outcome: 'concluded',
      turnCount: 3,
      nextSpeakerBotId: null,
      outcomeMessageId: report.serverId,
      approval
    },
    { state: 'done', resultText: 'Finance keeps 60k.' }
  )
  const { container } = showGroup([closed], [ORIGIN, ...turns, report])
  const row = container.querySelector(`[data-contact-message="${report.clientId}"]`)!
  expect(row.textContent).toContain('Finance')
  expect(screen.getAllByText(report.body)).toHaveLength(1)
  const card = container.querySelector('[data-inline-discussion]')!
  expect(card.querySelector('[data-discussion-status]')?.textContent).toBe(
    'Agreed · Confirmed by Alice and Bob'
  )
  expect(card.querySelector('[data-discussion-result]')?.className).toContain('truncate')
  expect(card.textContent).not.toContain(report.body)
})

it('starts a message to the own bot before what was already written', async () => {
  const waiting = discussionDelegation({
    phase: 'paused',
    pauseReason: 'approval',
    turnCount: 3,
    approval: { ...approval, approved: [] }
  })
  const { container } = showGroup([waiting], [ORIGIN, ...turns, report])
  const input = container.querySelector('textarea')!
  fireEvent.change(input, { target: { value: 'less for the event' } })
  fireEvent.click(screen.getByRole('button', { name: 'Request changes' }))
  expect(input.value).toBe('@Finance less for the event')
  await waitFor(() => expect(document.activeElement).toBe(input))
})

it('keeps the turns out of the main chat before the discussion itself has arrived', () => {
  const { container } = showGroup([])
  expect(container.querySelector('[data-inline-discussion]')).toBeNull()
  expect(screen.queryByText('Turn text 1')).toBeNull()
})

it('draws the same card in a one-to-one chat', () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the row reads only these.
  const person = { id: BOB, name: 'Bob', face: { kind: 'initial' } } as unknown as ContactView
  const { container } = render(
    <TooltipProvider>
      <ContactChatDelegationRow
        message={ORIGIN}
        conversation={null}
        accountId={ALICE}
        person={person}
        delegations={{
          delegations: [delegation],
          byOriginMessageId: new Map([[delegation.originMessageId, delegation]]),
          byId: new Map([[delegation.id, delegation]]),
          busyId: null,
          actions: {},
          createDelegation: async () => null,
          refresh: async () => {}
        }}
      />
    </TooltipProvider>
  )
  expect(container.querySelectorAll('[data-inline-discussion]')).toHaveLength(1)
  expect(container.querySelector('[data-discussion-number]')?.textContent).toBe('#1')
  expect(container.querySelector('[data-discussion-status]')?.textContent).toBe(
    'Discussing · turn 4 of 6'
  )
})

it('never turns a discussion into a thread, and still finds other threads', () => {
  const origin = { kind: 'group', accountId: ALICE, originId: CHAT, conversationId: CHAT } as const
  const threads = (list: typeof messages) =>
    computeHydratedThreadsFromMessages({ origin, messages: list, existing: [], deletedIds: [] })
  expect(threads(messages)).toBeNull()
  const reply = chatMessage(9, 'Aside', { metadata: { thread: { id: 'aside', title: 'Aside' } } })
  expect(threads([...messages, reply])?.nextList.map(({ id }) => id)).toEqual(['aside'])
})

it('counts a run started by the card or a turn as the discussion, not the main chat', () => {
  const run = (triggerMessageId: string | null) => ({ triggerMessageId })
  const runs = [run(ORIGIN.serverId), run(turns[0]!.serverId), run(after.serverId)]
  expect(filterAgentRunsForThread(runs, null, messages)).toEqual([run(after.serverId)])
})

it('names the sender again after a card', () => {
  const next = chatMessage(1, 'Done', {
    senderId: ALICE,
    senderKind: 'bot',
    senderBotId: ALICE_BOT,
    kind: 'bot_reply'
  })
  const headers = (first: typeof next): (boolean | null)[] =>
    buildConversationTranscriptSlots({
      messages: [first, next],
      accountId: ALICE,
      isSystemMessage: () => false,
      trackedAnchorKeys: new Set(),
      hasBottomRuns: false
    }).slots.flatMap((slot) => (slot.kind === 'message' ? [slot.showHeader] : []))
  expect(headers(ORIGIN)).toEqual([true, true])
  expect(headers({ ...ORIGIN, kind: 'bot_reply', metadata: {} })).toEqual([true, false])
})

it('names the sender again after a card in a short one-to-one chat too', () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rows read only these.
  const person = { id: BOB, name: 'Bob', face: { kind: 'initial' } } as unknown as ContactView
  const next = chatMessage(1, 'Done', {
    senderId: BOB,
    senderKind: 'bot',
    senderBotId: ALICE_BOT,
    kind: 'bot_reply'
  })
  const rowAfter = (first: typeof next): string | null | undefined => {
    const { container, unmount } = render(
      <TooltipProvider>
        <ContactChatTranscriptMessages
          messages={[first, next]}
          activeRuns={[]}
          conversation={null}
          ownBots={[]}
          accountId={ALICE}
          person={person}
          delegations={{
            delegations: [delegation],
            byOriginMessageId: new Map([[delegation.originMessageId, delegation]]),
            byId: new Map([[delegation.id, delegation]]),
            busyId: null,
            actions: {},
            createDelegation: async () => null,
            refresh: async () => {}
          }}
          mentionHints={[]}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onReply={vi.fn()}
        />
      </TooltipProvider>
    )
    const text = container.querySelector(`[data-contact-message="${next.clientId}"]`)?.textContent
    unmount()
    return text
  }
  const origin = { ...ORIGIN, senderId: BOB, senderKind: 'bot' as const, senderBotId: ALICE_BOT }
  const named = rowAfter(origin)!
  const continued = rowAfter({ ...origin, kind: 'bot_reply', metadata: {} })!
  expect(named.length).toBeGreaterThan(continued.length)
})

it('gives the rail one stop for the card, with how it stands', () => {
  const items = extractUnifiedGroupRailItems({
    group: GROUP,
    accountId: ALICE,
    messages: [ORIGIN, after],
    delegations: [delegation],
    attachmentText: () => '',
    discussionStatus: () => 'Discussing · turn 4 of 6'
  })
  expect(items).toMatchObject([
    {
      id: ORIGIN.clientId,
      scrollKey: ORIGIN.clientId,
      senderName: 'Finance',
      promptPreview: 'Split the launch budget',
      replyPreview: 'Discussing · turn 4 of 6'
    },
    { id: after.clientId }
  ])
})

it('finds a discussion only from the message that opened it', () => {
  const lookup = buildDiscussionLookup([delegation])
  expect(lookup(ORIGIN)).toBe(delegation)
  expect(lookup({ ...ORIGIN, serverId: null })).toBe(delegation)
  expect(lookup({ ...ORIGIN, kind: 'bot_reply' })).toBeNull()
  expect(buildDiscussionLookup([{ ...delegation, discussion: undefined }])(ORIGIN)).toBeNull()
})
