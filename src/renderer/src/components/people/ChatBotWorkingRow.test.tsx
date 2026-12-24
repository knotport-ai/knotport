// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type ActiveAgentRunView,
  type DirectConversationView,
  type GroupConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import { UnifiedGroupTranscript } from '../bots/UnifiedGroupTranscript'
import { partitionAnchoredAgentRuns } from './ChatBotWorkingRow'
import { WORKING_RUN_EXIT_DURATION_MS } from './ChatBotWorkingRunList'
import { ContactChatTranscriptMessages } from './ContactChatTranscriptMessages'
import type { ContactView } from './people-view-model'

const ME_ID = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const PEER_ID = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const CONV_ID = ConversationIdSchema.parse('0193a601-2200-7000-9001-000000000001')
const OWN_BOT_ID = BotIdSchema.parse('bot_remember_anything')
const PEER_BOT_ID = BotIdSchema.parse('bot_kordi_peer')

const PEER: ContactView = {
  id: PEER_ID,
  name: 'Sam York',
  handle: '@samyork',
  face: { kind: 'generated', seed: 'samyork' },
  presence: { kind: 'online' },
  agentsAllowed: true
}

const EMPTY_DELEGATIONS: ConversationDelegationsState = {
  delegations: [],
  byOriginMessageId: new Map(),
  byId: new Map(),
  busyId: null,
  actions: {
    onAccept: async () => {},
    onAskBack: async () => {},
    onAnswer: async () => {},
    onComplete: async () => {},
    onDecline: async () => {},
    onWithdraw: async () => {}
  },
  createDelegation: async () => null,
  refresh: async () => {}
}

const CONVERSATION: DirectConversationView = {
  id: CONV_ID,
  peerAccountId: PEER_ID,
  peerActive: true,
  botMembers: [
    {
      kind: 'bot',
      botId: OWN_BOT_ID,
      ownerAccountId: ME_ID,
      invitedByAccountId: ME_ID,
      displayName: 'Remember anything',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'remember-seed',
        rendererVersion: 'gaze-3d-v1',
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'conversation',
      membershipState: 'active',
      hostOnline: false,
      joinedAt: '2026-12-08T00:00:00Z',
      leftAt: null
    },
    {
      kind: 'bot',
      botId: PEER_BOT_ID,
      ownerAccountId: PEER_ID,
      invitedByAccountId: PEER_ID,
      displayName: 'kordi',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'kordi-seed',
        rendererVersion: 'gaze-3d-v1',
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'conversation',
      membershipState: 'active',
      hostOnline: true,
      joinedAt: '2026-12-08T00:00:00Z',
      leftAt: null
    }
  ],
  latestSequence: 3,
  deliveredSequence: 3,
  readSequence: 3,
  peerDeliveredSequence: 3,
  peerReadSequence: 3,
  readOutboxSequence: 3,
  unreadCount: 0,
  lastMessage: null,
  updatedAt: '2026-12-08T18:05:00Z'
}

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

describe('1:1 DM Bot offline anchoring and grammar', () => {
  it('anchors Bot offline notice directly under its triggering message, uses "your Knotport" for own bots, and falls back to bottom when trigger is absent', () => {
    const trigger1Id = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0201')
    const trigger2Id = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0202')
    const missingTriggerId = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0299')

    const peerTriggerMsg: MessageView = {
      clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0211'),
      serverId: trigger1Id,
      conversationId: CONV_ID,
      serverSeq: 1,
      senderId: PEER_ID,
      senderKind: 'person',
      kind: 'text',
      body: '@Remember anything hi',
      createdAt: '2026-12-08T18:01:00.000Z',
      state: 'sent',
      failureReason: null
    }
    const laterMsg: MessageView = {
      clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0212'),
      serverId: trigger2Id,
      conversationId: CONV_ID,
      serverSeq: 2,
      senderId: ME_ID,
      senderKind: 'person',
      kind: 'text',
      body: '@kordi hi',
      createdAt: '2026-12-08T18:02:00.000Z',
      state: 'sent',
      failureReason: null
    }

    const activeRuns: ActiveAgentRunView[] = [
      {
        runId: 'run-offline-anchored',
        conversationId: CONV_ID,
        botId: OWN_BOT_ID,
        ownerAccountId: ME_ID,
        state: 'offline',
        startedAt: null,
        stepLabel: null,
        triggerMessageId: trigger1Id
      },
      {
        runId: 'run-offline-fallback',
        conversationId: CONV_ID,
        botId: PEER_BOT_ID,
        ownerAccountId: PEER_ID,
        state: 'offline',
        startedAt: null,
        stepLabel: null,
        triggerMessageId: missingTriggerId
      }
    ]

    const { container } = render(
      <TooltipProvider>
        <ContactChatTranscriptMessages
          messages={[peerTriggerMsg, laterMsg]}
          activeRuns={activeRuns}
          conversation={CONVERSATION}
          ownBots={[]}
          accountId={ME_ID}
          person={PEER}
          delegations={EMPTY_DELEGATIONS}
          mentionHints={[]}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onReply={vi.fn()}
        />
      </TooltipProvider>
    )

    // Anchored offline notice stays pinned right below trigger1Id (before laterMsg) and says "your Knotport".
    const anchored = container.querySelector<HTMLElement>(
      `[data-anchored-agent-runs="${trigger1Id}"]`
    )
    expect(anchored).not.toBeNull()
    expect(anchored?.textContent).toContain(
      'Remember anything is offline. Open Knotport on the computer that hosts it.'
    )
    expect(anchored?.textContent).not.toContain('You’s')

    const msg1El = container.querySelector<HTMLElement>(
      `[data-contact-message="${peerTriggerMsg.clientId}"]`
    )
    const msg2El = container.querySelector<HTMLElement>(
      `[data-contact-message="${laterMsg.clientId}"]`
    )
    expect(msg1El && anchored && msg2El).toBeTruthy()
    expect(
      Boolean(msg1El!.compareDocumentPosition(anchored!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
    expect(
      Boolean(anchored!.compareDocumentPosition(msg2El!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)

    // Out-of-window trigger falls back to bottom container with peer's possessive name.
    const bottom = container.querySelector<HTMLElement>('[data-contact-chat-active-runs]')
    expect(bottom?.textContent).toContain(
      'kordi is offline. Ask Sam York to open Knotport on the computer that hosts it.'
    )
  })
})

describe('Multi-agent working placeholders, smooth collapse exit, and status polish', () => {
  function makeMsg(idSuffix: string, overrides: Partial<MessageView> = {}): MessageView {
    return {
      clientId: ClientMessageIdSchema.parse(`0193a601-2200-7000-9001-aabbccdd${idSuffix}`),
      serverId: ServerMessageIdSchema.parse(`0193a601-2200-7000-9001-aabbccde${idSuffix}`),
      conversationId: CONV_ID,
      serverSeq: 1,
      senderId: ME_ID,
      senderKind: 'person',
      kind: 'text',
      body: 'hello',
      createdAt: '2026-12-08T18:01:00.000Z',
      state: 'sent',
      failureReason: null,
      ...overrides
    }
  }

  it('anchors queued, claimed, working, and offline runs under their trigger message with zero teleport while unmatched runs fall back to bottomRuns', () => {
    const trigger1 = makeMsg('0301', { serverSeq: 1, body: '@Remember anything @kordi hi' })
    const trigger2 = makeMsg('0302', { serverSeq: 2, body: 'follow up' })

    const runs: ActiveAgentRunView[] = [
      {
        runId: 'run-b',
        conversationId: CONV_ID,
        botId: PEER_BOT_ID,
        ownerAccountId: PEER_ID,
        state: 'queued',
        startedAt: 2_000,
        stepLabel: null,
        triggerMessageId: trigger1.serverId
      },
      {
        runId: 'run-a',
        conversationId: CONV_ID,
        botId: OWN_BOT_ID,
        ownerAccountId: ME_ID,
        state: 'working',
        startedAt: 1_000,
        stepLabel: 'Searching memory…',
        triggerMessageId: trigger1.serverId
      },
      {
        runId: 'run-offline',
        conversationId: CONV_ID,
        botId: OWN_BOT_ID,
        ownerAccountId: ME_ID,
        state: 'offline',
        startedAt: null,
        stepLabel: null,
        triggerMessageId: trigger1.serverId
      },
      {
        runId: 'run-c-tie',
        conversationId: CONV_ID,
        botId: PEER_BOT_ID,
        ownerAccountId: PEER_ID,
        state: 'claimed',
        startedAt: 2_000,
        stepLabel: null,
        triggerMessageId: trigger2.serverId
      },
      {
        runId: 'run-untriggered',
        conversationId: CONV_ID,
        botId: OWN_BOT_ID,
        ownerAccountId: ME_ID,
        state: 'working',
        startedAt: 3_000,
        stepLabel: null,
        triggerMessageId: null
      }
    ]

    const { byTriggerMessageKey, bottomRuns, workingOrderByRunId } = partitionAnchoredAgentRuns(
      [trigger1, trigger2],
      runs
    )

    // All trigger-matched runs (working, queued, claimed, offline) anchor under their trigger sorted deterministically.
    expect(byTriggerMessageKey.get(trigger1.clientId)?.map((r) => r.runId)).toEqual([
      'run-a',
      'run-b',
      'run-offline'
    ])
    expect(byTriggerMessageKey.get(trigger2.clientId)?.map((r) => r.runId)).toEqual(['run-c-tie'])
    // Only untriggered / unmatched runs fall back to bottomRuns.
    expect(bottomRuns.map((r) => r.runId)).toEqual(['run-untriggered'])
    // Concurrent active non-offline runs receive a deterministic global 1..N order (offline excluded).
    expect(workingOrderByRunId.get('run-a')).toBe(1)
    expect(workingOrderByRunId.get('run-b')).toBe(2)
    expect(workingOrderByRunId.get('run-c-tie')).toBe(3)
    expect(workingOrderByRunId.get('run-untriggered')).toBe(4)
    expect(workingOrderByRunId.has('run-offline')).toBe(false)

    // Transitioning run-b queued -> claimed -> working keeps exact anchored slot with zero teleport.
    const nextRuns = runs.map((r) =>
      r.runId === 'run-b' ? { ...r, state: 'working' as const, stepLabel: 'Drafting' } : r
    )
    const afterTransition = partitionAnchoredAgentRuns([trigger1, trigger2], nextRuns)
    expect(afterTransition.byTriggerMessageKey.get(trigger1.clientId)?.map((r) => r.runId)).toEqual(
      ['run-a', 'run-b', 'run-offline']
    )
    expect(afterTransition.byTriggerMessageKey.get(trigger2.clientId)?.map((r) => r.runId)).toEqual(
      ['run-c-tie']
    )
    expect(afterTransition.bottomRuns.map((r) => r.runId)).toEqual(['run-untriggered'])
  })

  const makeBaseProps = (resetKey?: string) => ({
    conversation: CONVERSATION,
    ownBots: [] as const,
    accountId: ME_ID,
    person: PEER,
    delegations: EMPTY_DELEGATIONS,
    mentionHints: [] as const,
    ...(resetKey ? { resetKey } : {}),
    onRetry: vi.fn(),
    onDiscard: vi.fn(),
    onReply: vi.fn()
  })

  it('appends new user messages after an earlier anchored Working row, keeps it anchored when a later Bot finishes first, and smoothly collapses it when its chronological reply lands', () => {
    vi.useFakeTimers()
    const msg1 = makeMsg('0351', {
      serverSeq: 1,
      body: '@Remember anything hi',
      mentions: [{ kind: 'bot', botId: OWN_BOT_ID, label: 'Remember anything' }],
      createdAt: '2026-12-08T18:01:00.000Z'
    })
    const msg2 = makeMsg('0352', {
      serverSeq: 2,
      body: '@kordi hiqeq',
      mentions: [{ kind: 'bot', botId: PEER_BOT_ID, label: 'kordi' }],
      createdAt: '2026-12-08T18:01:02.000Z'
    })
    const runA: ActiveAgentRunView = {
      runId: 'run-a-slow',
      conversationId: CONV_ID,
      botId: OWN_BOT_ID,
      ownerAccountId: ME_ID,
      state: 'working',
      startedAt: 1_000,
      stepLabel: 'Thinking',
      triggerMessageId: msg1.serverId
    }
    const runB: ActiveAgentRunView = {
      runId: 'run-b-fast',
      conversationId: CONV_ID,
      botId: PEER_BOT_ID,
      ownerAccountId: PEER_ID,
      state: 'working',
      startedAt: 2_000,
      stepLabel: 'Answering',
      triggerMessageId: msg2.serverId
    }

    const baseProps = makeBaseProps(CONV_ID)

    const { container, rerender } = render(
      <TooltipProvider>
        <ContactChatTranscriptMessages
          {...baseProps}
          messages={[msg1, msg2]}
          activeRuns={[runA, runB]}
        />
      </TooltipProvider>
    )

    // Exact DOM order: msg1 -> BotA Working (Queue 1) -> msg2 -> BotB Working (Queue 2), nothing in bottomRuns.
    expect(container.querySelector('[data-contact-chat-active-runs]')).toBeNull()
    const msg1El = container.querySelector<HTMLElement>(`[data-contact-message="${msg1.clientId}"]`)
    const anchor1El = container.querySelector<HTMLElement>(
      `[data-anchored-agent-runs="${msg1.serverId}"]`
    )
    const msg2El = container.querySelector<HTMLElement>(`[data-contact-message="${msg2.clientId}"]`)
    const anchor2El = container.querySelector<HTMLElement>(
      `[data-anchored-agent-runs="${msg2.serverId}"]`
    )
    expect(msg1El && anchor1El && msg2El && anchor2El).toBeTruthy()
    expect(
      Boolean(msg1El!.compareDocumentPosition(anchor1El!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
    expect(
      Boolean(anchor1El!.compareDocumentPosition(msg2El!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
    expect(
      Boolean(msg2El!.compareDocumentPosition(anchor2El!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
    expect(anchor1El?.querySelector('[data-agent-run-order]')?.textContent).toBe('Queue 1')
    expect(anchor2El?.querySelector('[data-agent-run-order]')?.textContent).toBe('Queue 2')

    // BotB finishes first: its reply lands right below msg2 (atomic swap), while BotA stays anchored under msg1.
    const botBReply = makeMsg('0353', {
      serverSeq: 3,
      senderId: PEER_ID,
      senderKind: 'bot',
      senderBotId: PEER_BOT_ID,
      kind: 'bot_reply',
      body: 'Fast reply from kordi',
      metadata: { answers_message_id: msg2.serverId },
      createdAt: '2026-12-08T18:01:04.000Z'
    })
    rerender(
      <TooltipProvider>
        <ContactChatTranscriptMessages
          {...baseProps}
          messages={[msg1, msg2, botBReply]}
          activeRuns={[runA]}
        />
      </TooltipProvider>
    )

    // BotB swapped atomically (no exiting flash), while BotA remains anchored BEFORE msg2 & botBReply without its queue position.
    expect(container.querySelector('[data-agent-run-exiting="true"]')).toBeNull()
    expect(container.querySelector(`[data-anchored-agent-runs="${msg2.serverId}"]`)).toBeNull()
    const stillAnchored1 = container.querySelector<HTMLElement>(
      `[data-anchored-agent-runs="${msg1.serverId}"]`
    )
    const botBReplyEl = container.querySelector<HTMLElement>(
      `[data-contact-message="${botBReply.clientId}"]`
    )
    expect(stillAnchored1 && botBReplyEl).toBeTruthy()
    expect(stillAnchored1?.querySelector('[data-agent-run-order]')).toBeNull()
    expect(
      Boolean(stillAnchored1!.compareDocumentPosition(msg2El!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
    expect(
      Boolean(msg2El!.compareDocumentPosition(botBReplyEl!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)

    // BotA finishes later: its anchored Working row under msg1 smoothly collapses out while its reply appends at bottom.
    const botAReply = makeMsg('0354', {
      serverSeq: 4,
      senderId: ME_ID,
      senderKind: 'bot',
      senderBotId: OWN_BOT_ID,
      kind: 'bot_reply',
      body: 'Final reply from Remember anything',
      metadata: { answers_message_id: msg1.serverId },
      createdAt: '2026-12-08T18:01:09.000Z'
    })
    rerender(
      <TooltipProvider>
        <ContactChatTranscriptMessages
          {...baseProps}
          messages={[msg1, msg2, botBReply, botAReply]}
          activeRuns={[]}
        />
      </TooltipProvider>
    )

    const exitingA = container.querySelector<HTMLElement>('[data-agent-run-exiting="true"]')
    expect(exitingA?.getAttribute('data-agent-run-item')).toBe('run-a-slow')
    expect(exitingA?.closest(`[data-anchored-agent-runs="${msg1.serverId}"]`)).not.toBeNull()

    act(() => {
      vi.advanceTimersByTime(WORKING_RUN_EXIT_DURATION_MS + 20)
    })
    expect(container.querySelector('[data-agent-run-exiting="true"]')).toBeNull()
    expect(container.querySelector('[data-anchored-agent-runs]')).toBeNull()

    const renderedMsgIds = [
      ...container.querySelectorAll<HTMLElement>('[data-contact-message]')
    ].map((el) => el.getAttribute('data-contact-message'))
    expect(renderedMsgIds).toEqual([
      msg1.clientId,
      msg2.clientId,
      botBReply.clientId,
      botAReply.clientId
    ])
  })

  it('orders concurrent runs with queue badges, smoothly collapses out-of-order completion, and renders final replies chronologically', () => {
    vi.useFakeTimers()
    const trigger = makeMsg('0401', { serverSeq: 1, body: '@Remember anything @kordi compare' })
    const run1: ActiveAgentRunView = {
      runId: 'run-1',
      conversationId: CONV_ID,
      botId: OWN_BOT_ID,
      ownerAccountId: ME_ID,
      state: 'working',
      startedAt: 1_000,
      stepLabel: 'Working...',
      triggerMessageId: trigger.serverId
    }
    const run2: ActiveAgentRunView = {
      runId: 'run-2',
      conversationId: CONV_ID,
      botId: PEER_BOT_ID,
      ownerAccountId: PEER_ID,
      state: 'working',
      startedAt: 2_000,
      stepLabel: 'Searching memory…',
      triggerMessageId: trigger.serverId
    }

    const baseProps = makeBaseProps(CONV_ID)

    const { container, rerender } = render(
      <TooltipProvider>
        <ContactChatTranscriptMessages
          {...baseProps}
          messages={[trigger]}
          activeRuns={[run2, run1]}
        />
      </TooltipProvider>
    )

    // Stable order is run-1 (Queue 1) then run-2 (Queue 2) even when passed reversed.
    const items = [...container.querySelectorAll<HTMLElement>('[data-agent-run-item]')]
    expect(items.map((el) => el.getAttribute('data-agent-run-item'))).toEqual(['run-1', 'run-2'])
    expect(items[0]?.querySelector('[data-agent-run-order]')?.textContent).toBe('Queue 1')
    expect(items[1]?.querySelector('[data-agent-run-order]')?.textContent).toBe('Queue 2')
    expect(items[0]?.querySelector('[data-agent-semantic-loader="working"]')).not.toBeNull()

    // Redundant "Working..." stepLabel is suppressed while distinct "Searching memory…" is shown.
    expect(items[0]?.querySelector('[data-native-chat-step-label]')).toBeNull()
    expect(items[0]?.textContent).not.toContain('· Working')
    expect(items[1]?.querySelector('[data-native-chat-step-label]')?.textContent).toBe(
      'Searching memory…'
    )

    // Bot #2 (kordi) finishes FIRST while Bot #1 is still running.
    const bot2Reply = makeMsg('0402', {
      serverSeq: 2,
      senderId: PEER_ID,
      senderKind: 'bot',
      senderBotId: PEER_BOT_ID,
      kind: 'bot_reply',
      body: 'Fast answer from kordi',
      createdAt: '2026-12-08T18:01:03.000Z'
    })

    rerender(
      <TooltipProvider>
        <ContactChatTranscriptMessages
          {...baseProps}
          messages={[trigger, bot2Reply]}
          activeRuns={[run1]}
        />
      </TooltipProvider>
    )

    // Bot #2's Working placeholder enters smooth exiting state while Bot #1 stays steady and omits #1.
    const exitingEl = container.querySelector<HTMLElement>('[data-agent-run-exiting="true"]')
    expect(exitingEl?.getAttribute('data-agent-run-item')).toBe('run-2')
    expect(exitingEl?.getAttribute('aria-hidden')).toBe('true')
    const activeRun1El = container.querySelector<HTMLElement>('[data-agent-run-item="run-1"]')
    expect(activeRun1El?.getAttribute('data-agent-run-exiting')).toBeNull()
    expect(activeRun1El?.querySelector('[data-agent-run-order]')).toBeNull()

    // After transition duration, exiting Bot #2 unmounts cleanly while Bot #1 remains active.
    act(() => {
      vi.advanceTimersByTime(WORKING_RUN_EXIT_DURATION_MS + 20)
    })
    expect(container.querySelector('[data-agent-run-exiting="true"]')).toBeNull()
    expect(container.querySelector('[data-agent-run-item="run-1"]')).not.toBeNull()

    // Bot #1 finishes later; even if messages array arrives out of order, replies render strictly chronologically.
    const bot1Reply = makeMsg('0403', {
      serverSeq: 3,
      senderId: ME_ID,
      senderKind: 'bot',
      senderBotId: OWN_BOT_ID,
      kind: 'bot_reply',
      body: 'Later answer from Remember anything',
      createdAt: '2026-12-08T18:01:08.000Z'
    })
    rerender(
      <TooltipProvider>
        <ContactChatTranscriptMessages
          {...baseProps}
          messages={[bot1Reply, trigger, bot2Reply]}
          activeRuns={[]}
        />
      </TooltipProvider>
    )

    // Bot #1 was anchored above bot2Reply while bot1Reply appends below it, so it smoothly collapses out and unmounts.
    expect(
      container
        .querySelector('[data-agent-run-exiting="true"]')
        ?.getAttribute('data-agent-run-item')
    ).toBe('run-1')
    act(() => {
      vi.advanceTimersByTime(WORKING_RUN_EXIT_DURATION_MS + 20)
    })
    expect(container.querySelector('[data-agent-run-exiting="true"]')).toBeNull()
    expect(container.querySelector('[data-anchored-agent-runs]')).toBeNull()
    expect(container.querySelector('[data-contact-chat-active-runs]')).toBeNull()

    const renderedMsgIds = [
      ...container.querySelectorAll<HTMLElement>('[data-contact-message]')
    ].map((el) => el.getAttribute('data-contact-message'))
    expect(renderedMsgIds).toEqual([trigger.clientId, bot2Reply.clientId, bot1Reply.clientId])
  })

  it('clears exiting placeholders immediately when switching conversation or thread', () => {
    vi.useFakeTimers()
    const trigger = makeMsg('0501', { serverSeq: 1, body: '@Remember anything @kordi hi' })
    const run1: ActiveAgentRunView = {
      runId: 'run-switch-1',
      conversationId: CONV_ID,
      botId: OWN_BOT_ID,
      ownerAccountId: ME_ID,
      state: 'working',
      startedAt: 1_000,
      stepLabel: 'Working',
      triggerMessageId: trigger.serverId
    }
    const run2: ActiveAgentRunView = {
      runId: 'run-switch-2',
      conversationId: CONV_ID,
      botId: PEER_BOT_ID,
      ownerAccountId: PEER_ID,
      state: 'working',
      startedAt: 2_000,
      stepLabel: 'Reading',
      triggerMessageId: trigger.serverId
    }

    const baseProps = makeBaseProps()

    const { container, rerender } = render(
      <TooltipProvider>
        <ContactChatTranscriptMessages
          {...baseProps}
          resetKey={`${CONV_ID}:main`}
          messages={[trigger]}
          activeRuns={[run1, run2]}
        />
      </TooltipProvider>
    )

    // Drop run-2 so it enters exiting state.
    rerender(
      <TooltipProvider>
        <ContactChatTranscriptMessages
          {...baseProps}
          resetKey={`${CONV_ID}:main`}
          messages={[trigger]}
          activeRuns={[run1]}
        />
      </TooltipProvider>
    )
    expect(container.querySelector('[data-agent-run-exiting="true"]')).not.toBeNull()

    // Switching thread/conversation clears all exiting placeholders on the exact same render.
    rerender(
      <TooltipProvider>
        <ContactChatTranscriptMessages
          {...baseProps}
          resetKey={`${CONV_ID}:thread:t-2`}
          messages={[]}
          activeRuns={[]}
        />
      </TooltipProvider>
    )
    expect(container.querySelector('[data-agent-run-exiting="true"]')).toBeNull()
    expect(container.querySelector('[data-contact-chat-active-runs]')).toBeNull()
  })

  it('keeps queued and working runs stable in UnifiedGroupTranscript and smoothly collapses out-of-order completion', () => {
    vi.useFakeTimers()
    const trigger = makeMsg('0601', { serverSeq: 1, body: '@Remember anything @kordi check' })
    const group: GroupConversationView = {
      id: CONV_ID,
      kind: 'group',
      title: 'Team chat',
      groupAvatarAsset: null,
      origin: 'native',
      syncState: 'synced',
      folderWorkspaceId: null,
      speakingMode: 'when_mentioned',
      closedAt: null,
      closedByAccountId: null,
      members: [
        {
          kind: 'person',
          accountId: ME_ID,
          displayName: 'Me',
          avatarUrl: null,
          role: 'owner',
          membershipState: 'active',
          lastDeliveredSequence: 1,
          lastReadSequence: 1,
          joinedAt: '2026-12-08T00:00:00Z',
          leftAt: null
        },
        {
          kind: 'person',
          accountId: PEER_ID,
          displayName: 'Sam York',
          avatarUrl: null,
          role: 'member',
          membershipState: 'active',
          lastDeliveredSequence: 1,
          lastReadSequence: 1,
          joinedAt: '2026-12-08T00:00:00Z',
          leftAt: null
        }
      ],
      botMembers: (CONVERSATION.botMembers ?? []).map((bot) => ({ ...bot, hostOnline: true })),
      latestSequence: 2,
      deliveredSequence: 2,
      readSequence: 2,
      unreadCount: 0,
      needsYouCount: 0,
      lastMessage: null,
      sidebarOrder: 0,
      updatedAt: '2026-12-08T18:05:00Z'
    }
    const run1 = {
      runId: 'grp-run-1',
      botId: OWN_BOT_ID,
      ownerAccountId: ME_ID,
      state: 'queued' as const,
      startedAt: 1_000,
      stepLabel: null,
      triggerMessageId: trigger.serverId
    }
    const run2 = {
      runId: 'grp-run-2',
      botId: PEER_BOT_ID,
      ownerAccountId: PEER_ID,
      state: 'working' as const,
      startedAt: 2_000,
      stepLabel: 'Working',
      triggerMessageId: trigger.serverId
    }

    const { container, rerender } = render(
      <TooltipProvider>
        <UnifiedGroupTranscript
          group={group}
          accountId={ME_ID}
          messages={[trigger]}
          localBots={[]}
          activeRuns={[run1, run2]}
          reconcileKey={`${CONV_ID}:main`}
          delegations={[]}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onReply={vi.fn()}
        />
      </TooltipProvider>
    )

    // Both queued run1 and working run2 stay anchored under trigger (no bottom fallback).
    expect(container.querySelector('[data-unified-group-active-runs]')).toBeNull()
    const anchored = container.querySelector<HTMLElement>(
      `[data-anchored-agent-runs="${trigger.serverId}"]`
    )
    expect(anchored).not.toBeNull()
    const items = [...anchored!.querySelectorAll<HTMLElement>('[data-agent-run-item]')]
    expect(items.map((el) => el.getAttribute('data-agent-run-item'))).toEqual([
      'grp-run-1',
      'grp-run-2'
    ])
    expect(items[0]?.querySelector('[data-agent-run-order]')?.textContent).toBe('Queue 1')
    expect(items[1]?.querySelector('[data-agent-run-order]')?.textContent).toBe('Queue 2')
    expect(items[1]?.querySelector('[data-native-chat-step-label]')).toBeNull()

    // Bot #2 finishes while Bot #1 transitions to working.
    const bot2Reply = makeMsg('0602', {
      serverSeq: 2,
      senderId: PEER_ID,
      senderKind: 'bot',
      senderBotId: PEER_BOT_ID,
      kind: 'bot_reply',
      body: 'Group answer from kordi',
      metadata: { answers_message_id: trigger.serverId },
      createdAt: '2026-12-08T18:01:05.000Z'
    })
    rerender(
      <TooltipProvider>
        <UnifiedGroupTranscript
          group={group}
          accountId={ME_ID}
          messages={[trigger, bot2Reply]}
          localBots={[]}
          activeRuns={[{ ...run1, state: 'working', stepLabel: 'Checking repo' }]}
          reconcileKey={`${CONV_ID}:main`}
          delegations={[]}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onReply={vi.fn()}
        />
      </TooltipProvider>
    )

    expect(
      container
        .querySelector('[data-agent-run-exiting="true"]')
        ?.getAttribute('data-agent-run-item')
    ).toBe('grp-run-2')
    act(() => {
      vi.advanceTimersByTime(WORKING_RUN_EXIT_DURATION_MS + 20)
    })
    expect(container.querySelector('[data-agent-run-exiting="true"]')).toBeNull()
    expect(container.querySelector('[data-agent-run-item="grp-run-1"]')).not.toBeNull()
  })

  it('renders a queued run for an offline Bot (hostOnline: false) as an offline notice in the transcript', () => {
    const trigger = makeMsg('0699', { serverSeq: 1, body: '@Remember anything hi' })
    const queuedForOfflineBot: ActiveAgentRunView = {
      runId: 'run-queued-offline-host',
      conversationId: CONV_ID,
      botId: OWN_BOT_ID,
      ownerAccountId: ME_ID,
      state: 'queued',
      startedAt: 1_000,
      stepLabel: null,
      triggerMessageId: trigger.serverId
    }
    const { container } = render(
      <TooltipProvider>
        <ContactChatTranscriptMessages
          {...makeBaseProps()}
          messages={[trigger]}
          activeRuns={[queuedForOfflineBot]}
        />
      </TooltipProvider>
    )
    expect(container.querySelector(`[data-agent-run-offline="${OWN_BOT_ID}"]`)).not.toBeNull()
    expect(container.querySelector(`[data-agent-run-progress="${OWN_BOT_ID}"]`)).toBeNull()
  })
})
