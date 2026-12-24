// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ChatApi } from '../../../../../preload/api/chat/chat-api'
import {
  useProvideComposerBotMention,
  type ComposerBotMention
} from '../../conversations/composer-bot-mention'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../../shared/conversations/people'
import { resetChatClientStoreForTest } from '../chat-client-store'
import { resetDiscussionCardExpansionForTest } from './discussion-card-expansion'
import {
  ALICE,
  ALICE_BOT,
  BOB,
  BOB_BOT,
  CAROL,
  CHAT,
  chatMessage,
  discussionDelegation,
  GROUP,
  ORIGIN,
  turnMessage
} from './discussion-test-data'
import { GroupDiscussionRow } from './GroupDiscussionRow'
import { selectDiscussionTurns } from './use-discussion-turns'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/lib/bot-catalog', () => ({ useBots: () => [], readBots: () => [] }))

const ok = (value: unknown) => vi.fn(async () => ({ ok: true, value }))
const runs = vi.hoisted((): { list: unknown[] } => ({ list: [] }))
vi.mock('../use-chat-agent-runs', () => ({ useChatAgentRuns: () => runs.list }))

function installChat(overrides: Record<string, unknown> = {}) {
  const chat = {
    snapshot: async () => ({ status: 'off' }),
    onChanged: () => () => {},
    pauseDiscussion: ok(null),
    resumeDiscussion: ok(null),
    extendDiscussion: ok(null),
    approveDiscussion: ok(null),
    closeDiscussion: ok(null),
    listDiscussionEvents: ok([]),
    groupHistory: ok({ messages: [], hasMore: false, nextBeforeSequence: null }),
    ...overrides
  }
  resetChatClientStoreForTest()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the card calls only these.
  ;(window as unknown as { api: { chat: ChatApi } }).api = { chat: chat as unknown as ChatApi }
  return chat
}

function show(
  delegation: DelegationView,
  viewer: AccountId = ALICE,
  mentionBot: ComposerBotMention | null = vi.fn()
) {
  const Composer = (): null => {
    useProvideComposerBotMention(CHAT, mentionBot, () => {})
    return null
  }
  const node = (next: DelegationView): React.JSX.Element => (
    <TooltipProvider>
      <Composer />
      <GroupDiscussionRow
        message={ORIGIN}
        delegation={next}
        number={3}
        group={GROUP}
        accountId={viewer}
        localBots={[]}
      />
    </TooltipProvider>
  )
  const view = render(node(delegation))
  return { ...view, update: (next: DelegationView) => view.rerender(node(next)) }
}

const card = (): HTMLElement =>
  screen.getByRole('group', { name: 'Discussion: Split the launch budget' })
const actionNames = (): (string | null)[] =>
  within(card())
    .queryAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent)

const awaitingApproval = (...approved: AccountId[]): DelegationView =>
  discussionDelegation({
    phase: 'paused',
    pauseReason: 'approval',
    turnCount: 4,
    approval: {
      requiredAccountIds: [ALICE, BOB],
      approved: approved.map((accountId) => ({
        accountId,
        approvedAt: null,
        method: 'manual' as const,
        tier: null
      }))
    }
  })
const statusLine = (): string | null | undefined =>
  card().querySelector('[data-discussion-status]')?.textContent

beforeEach(() => {
  runs.list = []
  resetDiscussionCardExpansionForTest()
  installChat()
})
afterEach(() => {
  vi.restoreAllMocks()
  cleanup()
  resetChatClientStoreForTest()
  vi.clearAllMocks()
})

describe('who may do what', () => {
  const waiting = discussionDelegation({}, { state: 'requested' })
  const active = discussionDelegation({ turnCount: 2 })
  const paused = discussionDelegation({ phase: 'paused', pauseReason: 'budget', turnCount: 6 })
  const proposed = awaitingApproval()
  const signed = awaitingApproval(ALICE)
  const closed = discussionDelegation({ phase: 'closed', outcome: 'concluded' }, { state: 'done' })
  const member = { ...GROUP.members[0]!, accountId: CAROL }

  it.each([
    ['an owner while waiting', waiting, ALICE, ['Stop']],
    ['an owner during turns', active, BOB, ['Pause']],
    ['an owner once paused', paused, ALICE, ['Continue', 'End']],
    ['an owner who has not approved', proposed, ALICE, ['Approve', 'Request changes', 'Decline']],
    ['an owner who approved', signed, ALICE, ['Request changes', 'Decline']],
    ['the other owner then', signed, BOB, ['Approve', 'Request changes', 'Decline']],
    ['a group owner while it waits for approval', proposed, CAROL, []],
    ['an owner once closed', closed, ALICE, []],
    ['a group owner during turns', active, CAROL, ['Pause']],
    ['a group owner once paused', paused, CAROL, []]
  ] as const)('%s', (_name, delegation, viewer, expected) => {
    show(delegation, viewer)
    expect(actionNames().sort()).toEqual([...expected, 'Show turns'].sort())
  })

  it('gives another member nothing, and hides Pause after the last turn', () => {
    render(
      <TooltipProvider>
        <GroupDiscussionRow
          message={ORIGIN}
          delegation={active}
          number={3}
          group={{ ...GROUP, members: [member] }}
          accountId={CAROL}
          localBots={[]}
        />
      </TooltipProvider>
    )
    expect(actionNames()).toEqual(['Show turns'])
    cleanup()
    show(discussionDelegation({ turnCount: 3, nextSpeakerBotId: null }))
    expect(actionNames()).toEqual(['Show turns'])
  })
})

describe('controls', () => {
  const press = async (name: string): Promise<void> => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name }))
    })
  }

  it('adds turns at the budget, resumes an owner pause, and ends in the owner name', async () => {
    const chat = installChat()
    const target = { delegationId: ORIGIN.metadata?.delegation_id, expectedVersion: 1 }
    const view = show(discussionDelegation({ phase: 'paused', pauseReason: 'budget' }))
    await press('Continue')
    expect(chat.extendDiscussion).toHaveBeenCalledExactlyOnceWith(target)
    view.update(discussionDelegation({ phase: 'paused', pauseReason: 'owner' }))
    await press('Continue')
    expect(chat.resumeDiscussion).toHaveBeenCalledExactlyOnceWith(target)
    await press('End')
    expect(chat.closeDiscussion).toHaveBeenCalledExactlyOnceWith({
      ...target,
      outcome: 'stopped',
      resultText: 'Ended by Alice.'
    })
  })

  it('approves, starts a message to the own bot, and declines', async () => {
    const chat = installChat()
    const target = { delegationId: ORIGIN.metadata?.delegation_id, expectedVersion: 1 }
    const mentionBot = vi.fn()
    const view = show(awaitingApproval(), ALICE, mentionBot)
    expect(statusLine()).toBe('Waiting for your approval')
    for (const name of ['Approve', 'Request changes', 'Decline']) {
      expect(screen.getByRole('button', { name }).dataset.variant).toBe('ghost-muted')
    }
    await press('Approve')
    expect(chat.approveDiscussion).toHaveBeenCalledExactlyOnceWith(target)
    view.update(awaitingApproval(ALICE))
    expect(statusLine()).toBe('You approved · Waiting for Bob')
    await press('Request changes')
    expect(mentionBot).toHaveBeenCalledExactlyOnceWith({ botId: ALICE_BOT, name: 'Finance' })
    await press('Decline')
    expect(chat.closeDiscussion).toHaveBeenCalledExactlyOnceWith({
      ...target,
      outcome: 'stopped',
      resultText: 'Ended by Alice.'
    })
    cleanup()
    show(awaitingApproval(), BOB, mentionBot)
    await press('Request changes')
    expect(mentionBot).toHaveBeenLastCalledWith({ botId: BOB_BOT, name: 'Marketing' })
    cleanup()
    // A closed group has nowhere to write the change.
    show(awaitingApproval(), ALICE, null)
    // The answers stand on their own line, under the title they would cut.
    expect(actionNames()).toEqual(['Show turns', 'Approve', 'Decline'])
  })

  it('stays silent when someone else moved first, and reports any other failure', async () => {
    const refused = (discussionCode: string) => async () => ({
      ok: false,
      error: { kind: 'refused', reason: 'generic', discussionCode }
    })
    installChat({ pauseDiscussion: vi.fn(refused('DISCUSSION_STATE_CONFLICT')) })
    show(discussionDelegation({ turnCount: 1 }))
    await press('Pause')
    expect(toast.error).not.toHaveBeenCalled()
    cleanup()
    installChat({ pauseDiscussion: vi.fn(refused('DISCUSSION_NOT_FOUND')) })
    show(discussionDelegation({ turnCount: 1 }))
    await press('Pause')
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "Couldn't change the discussion. Try again."
    )
    cleanup()
    installChat({ resumeDiscussion: vi.fn(refused('DISCUSSION_PEER_UNAVAILABLE')) })
    show(discussionDelegation({ phase: 'paused', pauseReason: 'stalled' }))
    await press('Continue')
    expect(toast.error).toHaveBeenLastCalledWith(
      "The other Bot can't reply right now. Try again when it's online."
    )
  })

  it('names who paused it from its events', async () => {
    installChat({
      listDiscussionEvents: ok([
        { kind: 'paused', actorAccountId: BOB },
        { kind: 'paused', actorAccountId: ALICE }
      ])
    })
    show(discussionDelegation({ phase: 'paused', pauseReason: 'owner' }), CAROL)
    expect((await screen.findAllByText('Paused by Alice')).length).toBeGreaterThan(0)
  })
})

describe('turns', () => {
  const sixTurns = [1, 2, 3, 4, 5, 6].map((turn) => turnMessage(turn))

  it('stays folded, then opens every turn in order with nowhere to type', async () => {
    const groupHistory = vi.fn(async ({ beforeSequence }: { beforeSequence?: number }) => ({
      ok: true,
      value: beforeSequence
        ? { messages: [ORIGIN, ...sixTurns.slice(0, 3)], hasMore: true, nextBeforeSequence: 1 }
        : { messages: sixTurns.slice(3).toReversed(), hasMore: true, nextBeforeSequence: 5 }
    }))
    installChat({ groupHistory })
    show(discussionDelegation({ phase: 'paused', pauseReason: 'budget', turnCount: 6 }))
    expect(screen.queryByText('Turn text 1')).toBeNull()
    expect(groupHistory).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Show turns' }))
    await screen.findByText('Turn text 6')
    const list = screen.getByRole('list', { name: 'Discussion turns' })
    expect([...list.children].map((item) => item.textContent)).toEqual(
      sixTurns.map(({ body, senderId }) =>
        expect.stringMatching(
          new RegExp(`^${senderId === BOB ? 'Marketing' : 'Finance'}.*${body}$`)
        )
      )
    )
    // It stops at the card's own message even though older history remains.
    expect(groupHistory).toHaveBeenCalledTimes(2)
    expect(card().textContent).not.toContain('can post here')
    // No box of its own to scroll, so nothing is cut at its edge.
    expect(list.className).not.toMatch(/overflow|max-h/)
    expect(within(card()).queryByRole('textbox')).toBeNull()

    const toggle = screen.getByRole('button', { name: 'Hide turns' })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle)
    expect(screen.queryByText('Turn text 6')).toBeNull()
  })

  it('offers another try when a page fails', async () => {
    const groupHistory = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: { kind: 'unreachable' } })
      .mockResolvedValue({
        ok: true,
        value: { messages: [turnMessage(1)], hasMore: false, nextBeforeSequence: null }
      })
    installChat({ groupHistory })
    show(discussionDelegation({ turnCount: 1 }))
    fireEvent.click(screen.getByRole('button', { name: 'Show turns' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Turn text 1')).toBeTruthy()
    expect(screen.queryByText("Couldn't load every turn.")).toBeNull()
  })

  it('names each speaker by its message, also when one bot speaks twice in a row', () => {
    const again = { ...turnMessage(2), senderBotId: BOB_BOT, senderId: BOB }
    expect(
      selectDiscussionTurns([turnMessage(1), again, turnMessage(3)], discussionDelegation())
    ).toMatchObject([{ botId: BOB_BOT }, { botId: BOB_BOT }, { botId: BOB_BOT }])
  })

  it('counts only the two bots, whatever another message claims', () => {
    const forged: MessageView[] = [
      { ...turnMessage(2, 'person'), senderKind: 'person', senderBotId: null },
      { ...turnMessage(2, 'other bot'), senderBotId: chatMessage(9, '').senderBotId },
      {
        ...turnMessage(2, 'other discussion'),
        metadata: { discussion_id: 'x', discussion_turn: 2 }
      },
      { ...turnMessage(2, 'deleted'), deletedAt: '2026-12-08T00:05:00Z' }
    ]
    expect(
      selectDiscussionTurns([turnMessage(3), ...forged, turnMessage(1)], discussionDelegation())
    ).toMatchObject([{ index: 1 }, { index: 3 }])
  })
})

it('updates in place, shows the live step, and ends with why it was declined', async () => {
  runs.list = [
    {
      botId: 'bot_bob',
      triggerMessageId: ORIGIN.serverId,
      state: 'working',
      stepLabel: 'Reading the brief',
      startedAt: Date.now() - 12_000
    }
  ]
  const { container, update } = show(discussionDelegation())
  const node = card()
  expect(container.querySelector('[data-discussion-step]')?.textContent).toMatch(
    /Reading the brief · 1\ds/
  )
  const long = 'Finance keeps 60k. '.repeat(20).trim()
  // jsdom has no layout: three of the text's five lines fit.
  const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(100)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(60)
  update(
    discussionDelegation(
      { phase: 'closed', outcome: 'stopped', version: 7, turnCount: 6 },
      { state: 'declined', declineReason: long }
    )
  )
  expect(card()).toBe(node)
  expect(container.querySelector('[data-discussion-status]')?.textContent).toBe('Ended')
  expect(container.querySelector('[data-discussion-step]')).toBeNull()
  const result = container.querySelector('[data-discussion-result]')!
  expect(result.className).toContain('line-clamp-3')
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
  await waitFor(() => expect(result.className).not.toContain('line-clamp-3'))
  expect(node.className).not.toMatch(/\bborder|\bshadow|\bbg-(?!muted-foreground)/)
  // A result that fits offers nothing more to show, however long it is.
  height.mockReturnValue(60)
  update(
    discussionDelegation(
      { phase: 'closed', outcome: 'stopped', version: 8, turnCount: 6 },
      { state: 'declined', declineReason: `${long} Agreed.` }
    )
  )
  await waitFor(() => expect(container.textContent).toContain('60k. Agreed.'))
  expect(screen.queryByRole('button', { name: /Show (more|less)/ })).toBeNull()
})

it('previews an agreement on one line while folded, and leaves it to the turns once open', async () => {
  const conclusion = 'Finance keeps 60k and marketing gets 40k.'
  installChat({
    groupHistory: ok({
      messages: [ORIGIN, turnMessage(1), turnMessage(2, conclusion)],
      hasMore: false,
      nextBeforeSequence: null
    })
  })
  show(
    discussionDelegation(
      { phase: 'closed', outcome: 'concluded', turnCount: 2, outcomeMessageId: 'reply' },
      { state: 'done', resultText: conclusion }
    )
  )
  expect(card().querySelector('[data-discussion-status]')?.textContent).toBe('Agreed')
  expect(screen.getByText(conclusion).className).toContain('truncate')
  expect(actionNames()).toEqual(['Show turns'])
  fireEvent.click(screen.getByRole('button', { name: 'Show turns' }))
  await screen.findByText('Turn text 1')
  expect(card().querySelector('[data-discussion-result]')).toBeNull()
  expect(screen.getAllByText(conclusion)).toHaveLength(1)
})
