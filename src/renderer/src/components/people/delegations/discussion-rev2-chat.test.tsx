// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { UnifiedGroupChatView } from '@/components/bots/UnifiedGroupChat'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import { DISCUSSION_NOT_STARTED_REASONS } from '../../../../../shared/conversations/discussion-trigger'
import type { AccountId } from '../../../../../shared/conversations/people'
import { resetChatClientStoreForTest } from '../chat-client-store'
import { ALICE, ALICE_BOT, BOB, BOB_BOT, chatMessage, GROUP, ORIGIN } from './discussion-test-data'
import { discussionRev2, DRAFT_TEXT, finalDraft } from './discussion-test-data-rev2'
import { discussionTriggerText } from './discussion-trigger-words'

vi.mock('@/lib/bot-catalog', () => ({ useBots: () => [], readBots: () => [] }))
vi.mock('@/lib/bot-group-list', () => ({ useBotGroups: () => [] }))
vi.mock('@/components/bots/use-unified-groups', () => ({
  useUnifiedGroups: () => ({ accountId: null, groups: [] })
}))
const openTimeline = vi.hoisted(() => vi.fn())
vi.mock('@/components/conversations/conversation-open-target', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openConversationDelegation: openTimeline
}))

let chat: Record<string, unknown> = {}
beforeEach(() => {
  openTimeline.mockReset()
  chat = {
    snapshot: async () => ({
      status: 'ready',
      accountId: ALICE,
      conversationsByPeer: {},
      groups: [GROUP]
    }),
    onChanged: () => () => undefined,
    listDiscussionEvents: async () => ({ ok: true, value: [] }),
    listDelegations: async () => ({ ok: true, value: [] }),
    groupHistory: async () => ({
      ok: true,
      value: { messages: [], hasMore: false, nextBeforeSequence: null }
    })
  }
  Object.assign(window, { api: { chat } })
  resetChatClientStoreForTest()
})
afterEach(() => {
  cleanup()
  resetChatClientStoreForTest()
})

function show(
  messages: MessageView[],
  delegations: DelegationView[] = [],
  viewer: AccountId = ALICE
) {
  return render(
    <TooltipProvider>
      <UnifiedGroupChatView
        group={GROUP}
        accountId={viewer}
        messages={messages}
        localBots={[]}
        delegations={delegations}
        activeRuns={[]}
        onSend={vi.fn()}
        onRetry={vi.fn()}
        onDiscard={vi.fn()}
        onManageMembers={vi.fn()}
      />
    </TooltipProvider>
  ).container
}

const status = (delegation: DelegationView, viewer?: AccountId) => {
  const text = show([ORIGIN], [delegation], viewer).querySelector(
    '[data-discussion-status]'
  )?.textContent
  cleanup()
  return text
}

it('keeps the card to its number, topic, bots, round and phase, and opens the timeline', () => {
  const delegation = discussionRev2()
  const container = show([ORIGIN], [delegation])
  const card = container.querySelector('[data-inline-discussion]')!
  expect(card.textContent).toContain('#12')
  expect(card.textContent).toContain('Split the launch budget')
  expect(card.textContent).toContain("Discussion with Bob's Marketing")
  expect(card.textContent).toContain('Active · Round 2 of 6')
  fireEvent.click(card.querySelector('[data-discussion-open]')!)
  expect(openTimeline).toHaveBeenCalledWith(expect.objectContaining({ id: delegation.id }))
})

it('says in one line what each phase waits for', () => {
  const paused = (pauseReason: 'question' | 'approval' | 'bot_offline', extra = {}) =>
    discussionRev2({ phase: 'paused', pauseReason, ...extra })
  expect(status(paused('bot_offline', { nextSpeakerBotId: BOB_BOT }))).toBe(
    'Waiting for Marketing to come online · Round 2 of 6'
  )
  const asked = { questionCounts: { open: 1, answered: 0, openForAccountIds: [ALICE] } }
  expect(status(paused('question', asked))).toBe('Needs you · 1 question · Round 2 of 6')
  expect(status(paused('question', asked), BOB)).toBe('Waiting for Alice to answer · Round 2 of 6')
  const approval = {
    finalDraft: finalDraft(),
    approval: {
      requiredAccountIds: [ALICE, BOB],
      approved: [
        {
          accountId: BOB,
          approvedAt: null,
          method: 'automatic' as const,
          tier: 'full_access'
        }
      ],
      pendingAccountIds: [ALICE]
    }
  }
  expect(status(paused('approval', approval))).toBe('Waiting for your approval · Round 2 of 6')
  expect(status(paused('approval', approval), BOB)).toBe(
    'Confirmed for you automatically · Waiting for Alice · Round 2 of 6'
  )
  const closed = (closeReason: 'agreed' | 'declined' | 'stopped') =>
    discussionRev2({
      phase: 'closed',
      closeReason,
      outcome: closeReason === 'agreed' ? 'concluded' : 'stopped'
    })
  expect(status(closed('agreed'))).toBe('Agreed')
  expect(status(closed('declined'))).toBe('Declined')
  expect(status(closed('stopped'))).toBe('Stopped')
})

it('shows the agreed text once, whole, in the message the server posted', () => {
  const text = 'word '.repeat(400).trim()
  const closed = discussionRev2(
    {
      phase: 'closed',
      closeReason: 'agreed',
      outcome: 'concluded',
      finalDraft: finalDraft({ text, status: 'agreed' }),
      outcomeMessageId: chatMessage(9, '').serverId
    },
    { state: 'done', resultText: text }
  )
  const outcome = chatMessage(9, text, {
    senderId: ALICE,
    senderKind: 'bot',
    senderBotId: ALICE_BOT,
    kind: 'bot_reply',
    metadata: {
      discussion_outcome: {
        id: closed.id,
        topic: 'Split the launch budget',
        status: 'agreed',
        revision: 2
      }
    }
  })
  const container = show([ORIGIN, outcome], [closed])
  expect(container.textContent?.split(text)).toHaveLength(2)
  expect(container.querySelector('[data-inline-discussion]')?.textContent).not.toContain('word')
  const link = container.querySelector('[data-discussion-outcome]')!
  expect(link.textContent).toBe('Agreed · Split the launch budget')
  fireEvent.click(link)
  expect(openTimeline).toHaveBeenCalledWith(expect.objectContaining({ id: closed.id }))
  expect(DRAFT_TEXT).not.toBe('')
})

const asked = (trigger: Record<string, unknown>) =>
  chatMessage(5, '@Finance @Marketing settle the budget', {
    senderId: ALICE,
    mentions: [
      { kind: 'bot', botId: ALICE_BOT, label: 'Finance' },
      { kind: 'bot', botId: BOB_BOT, label: 'Marketing' }
    ],
    metadata: {
      discussion_trigger: {
        version: 1,
        initiator_bot_id: ALICE_BOT,
        peer_bot_id: BOB_BOT,
        peer_account_id: BOB,
        ...trigger
      }
    }
  })

it('says a discussion waits for an offline bot and offers Retry', async () => {
  chat.retryDiscussion = vi.fn(async () => ({
    ok: true,
    value: {
      trigger: {
        status: 'opened',
        reason: null,
        discussionId: 'd',
        initiatorBotId: ALICE_BOT,
        peerBotId: BOB_BOT,
        peerAccountId: BOB,
        retryable: false
      },
      delegation: discussionRev2()
    }
  }))
  const message = asked({ status: 'held', reason: 'PEER_BOT_OFFLINE', retryable: true })
  const container = show([message])
  await waitFor(() =>
    expect(container.querySelector('[data-discussion-trigger]')?.textContent).toContain(
      "Bob's Marketing is offline · Continues when it is back"
    )
  )
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(container.querySelector('[data-discussion-trigger]')).toBeNull())
  expect(chat.retryDiscussion).toHaveBeenCalledWith({
    conversationId: message.conversationId,
    messageId: message.serverId,
    body: message.body,
    botIds: [ALICE_BOT]
  })
})

it('keeps the newest reason when a retry is refused', async () => {
  chat.retryDiscussion = vi.fn(async () => ({
    ok: false,
    error: {
      kind: 'refused',
      reason: 'rejected',
      discussionCode: 'DISCUSSION_NOT_STARTED',
      discussionReason: 'DISCUSSION_LIMIT'
    }
  }))
  const container = show([
    asked({ status: 'not_started', reason: 'PEER_VERSION_UNSUPPORTED', retryable: true })
  ])
  expect(container.textContent).toContain('is too old for discussions')
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(container.textContent).toContain('Too many open discussions here'))
})

it('offers no Retry where trying again cannot help, and nothing once it started', () => {
  const refusedOnce = show([
    asked({ status: 'not_started', reason: 'TOO_MANY_BOTS', retryable: false })
  ])
  expect(refusedOnce.querySelector('[data-discussion-trigger]')?.textContent).toContain(
    'Discussions are between two Bots'
  )
  expect(refusedOnce.querySelector('[data-discussion-retry]')).toBeNull()
  cleanup()
  const opened = show([asked({ status: 'opened', reason: null })])
  expect(opened.querySelector('[data-discussion-trigger]')).toBeNull()
})

it('has its own words for every reason', () => {
  const t = (_key: string, text: string) => text
  const names = { bot: 'a', peerBot: 'b', peerOwner: 'c' }
  const words = DISCUSSION_NOT_STARTED_REASONS.map((reason) =>
    discussionTriggerText(reason, names, t)
  )
  expect(new Set(words).size).toBe(DISCUSSION_NOT_STARTED_REASONS.length)
})
