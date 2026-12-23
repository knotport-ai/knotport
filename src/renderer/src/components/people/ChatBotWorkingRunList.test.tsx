// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { UnifiedGroupTranscript } from '../bots/UnifiedGroupTranscript'
import { WORKING_RUN_EXIT_DURATION_MS } from './ChatBotWorkingRunList'
import { PrivateModeTimeline } from './private-mode/PrivateModeTimeline'
import type { PrivateBotRunStatus, PrivateChatMessage } from './private-mode/private-mode-types'

const SHU = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const LIN = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const GROUP_ID = ConversationIdSchema.parse('0193a601-2200-7000-9001-000000000099')
const BOT_A = BotIdSchema.parse('bot_remember_anything')
const BOT_B = BotIdSchema.parse('bot_nextknotport')
const PEER_ENDPOINT = 'person:acct_riya:macbook-pro'

const GROUP: GroupConversationView = {
  id: GROUP_ID,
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
      accountId: SHU,
      displayName: 'Shu',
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
      accountId: LIN,
      displayName: 'Lin',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 1,
      lastReadSequence: 1,
      joinedAt: '2026-12-08T00:00:00Z',
      leftAt: null
    }
  ],
  botMembers: [
    {
      kind: 'bot',
      botId: BOT_A,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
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
      hostOnline: true,
      joinedAt: '2026-12-08T00:00:00Z',
      leftAt: null
    },
    {
      kind: 'bot',
      botId: BOT_B,
      ownerAccountId: LIN,
      invitedByAccountId: LIN,
      displayName: 'nextknotport',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'nextknotport-seed',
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
  latestSequence: 4,
  deliveredSequence: 4,
  readSequence: 4,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: 0,
  updatedAt: '2026-12-08T18:05:00Z'
}

function makeGroupMsg(suffix: string, overrides: Partial<MessageView> = {}): MessageView {
  return {
    clientId: ClientMessageIdSchema.parse(`0193a601-2200-7000-9001-aabbccdd${suffix}`),
    serverId: ServerMessageIdSchema.parse(`0193a601-2200-7000-9001-aabbccde${suffix}`),
    conversationId: GROUP_ID,
    serverSeq: 1,
    senderId: SHU,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body: 'hello',
    createdAt: '2026-12-08T18:01:00.000Z',
    state: 'read',
    failureReason: null,
    ...overrides
  }
}

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

describe('Anchored Working row order across Unified Group and Private Mode', () => {
  it('anchors active Working rows under their trigger messages in UnifiedGroupTranscript, appends new messages after them, and smoothly collapses on chronological completion', () => {
    vi.useFakeTimers()
    const msg1 = makeGroupMsg('1101', {
      serverSeq: 1,
      body: '@Remember anything hi',
      mentions: [{ kind: 'bot', botId: BOT_A, label: 'Remember anything' }],
      createdAt: '2026-12-08T18:01:00.000Z'
    })
    const msg2 = makeGroupMsg('1102', {
      serverSeq: 2,
      body: '@nextknotport hiqeq',
      mentions: [{ kind: 'bot', botId: BOT_B, label: 'nextknotport' }],
      createdAt: '2026-12-08T18:01:02.000Z'
    })
    const run1 = {
      runId: 'grp-anchor-1',
      botId: BOT_A,
      ownerAccountId: SHU,
      state: 'working' as const,
      startedAt: 1_000,
      stepLabel: 'Searching notes',
      triggerMessageId: msg1.serverId
    }
    const run2 = {
      runId: 'grp-anchor-2',
      botId: BOT_B,
      ownerAccountId: LIN,
      state: 'working' as const,
      startedAt: 2_000,
      stepLabel: 'Drafting reply',
      triggerMessageId: msg2.serverId
    }

    const { container, rerender } = render(
      <TooltipProvider>
        <UnifiedGroupTranscript
          group={GROUP}
          accountId={SHU}
          messages={[msg1, msg2]}
          localBots={[]}
          activeRuns={[run1, run2]}
          reconcileKey={`${GROUP_ID}:main`}
          delegations={[]}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onReply={vi.fn()}
        />
      </TooltipProvider>
    )

    expect(container.querySelector('[data-unified-group-active-runs]')).toBeNull()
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

    // Bot B finishes first: its reply lands right below msg2 while Bot A stays anchored under msg1.
    const bot2Reply = makeGroupMsg('1103', {
      serverSeq: 3,
      senderId: LIN,
      senderKind: 'bot',
      senderBotId: BOT_B,
      kind: 'bot_reply',
      body: 'Fast answer from nextknotport',
      metadata: { answers_message_id: msg2.serverId },
      createdAt: '2026-12-08T18:01:05.000Z'
    })
    rerender(
      <TooltipProvider>
        <UnifiedGroupTranscript
          group={GROUP}
          accountId={SHU}
          messages={[msg1, msg2, bot2Reply]}
          localBots={[]}
          activeRuns={[run1]}
          reconcileKey={`${GROUP_ID}:main`}
          delegations={[]}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onReply={vi.fn()}
        />
      </TooltipProvider>
    )

    expect(container.querySelector('[data-agent-run-exiting="true"]')).toBeNull()
    const stillAnchor1 = container.querySelector<HTMLElement>(
      `[data-anchored-agent-runs="${msg1.serverId}"]`
    )
    expect(stillAnchor1).not.toBeNull()
    expect(stillAnchor1?.querySelector('[data-agent-run-order]')).toBeNull()
    expect(
      Boolean(stillAnchor1!.compareDocumentPosition(msg2El!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)

    // Bot A finishes later: anchored row under msg1 smoothly collapses while reply appends after bot2Reply.
    const bot1Reply = makeGroupMsg('1104', {
      serverSeq: 4,
      senderId: SHU,
      senderKind: 'bot',
      senderBotId: BOT_A,
      kind: 'bot_reply',
      body: 'Later answer from Remember anything',
      metadata: { answers_message_id: msg1.serverId },
      createdAt: '2026-12-08T18:01:09.000Z'
    })
    rerender(
      <TooltipProvider>
        <UnifiedGroupTranscript
          group={GROUP}
          accountId={SHU}
          messages={[msg1, msg2, bot2Reply, bot1Reply]}
          localBots={[]}
          activeRuns={[]}
          reconcileKey={`${GROUP_ID}:main`}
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
    ).toBe('grp-anchor-1')
    act(() => {
      vi.advanceTimersByTime(WORKING_RUN_EXIT_DURATION_MS + 20)
    })
    expect(container.querySelector('[data-agent-run-exiting="true"]')).toBeNull()
    expect(container.querySelector('[data-anchored-agent-runs]')).toBeNull()

    const msgOrder = [...container.querySelectorAll<HTMLElement>('[data-contact-message]')].map(
      (el) => el.getAttribute('data-contact-message')
    )
    expect(msgOrder).toEqual([msg1.clientId, msg2.clientId, bot2Reply.clientId, bot1Reply.clientId])
  })

  it('anchors PrivateModeTimeline Working rows under their trigger messages, keeps untriggered runs in bottomRuns, and collapses cleanly on completion', () => {
    vi.useFakeTimers()
    const msg1: PrivateChatMessage = {
      messageId: 'pm-m1',
      peerEndpointId: PEER_ENDPOINT,
      direction: 'outgoing',
      senderEndpointId: 'person:acct_me:primary',
      recipientEndpointId: PEER_ENDPOINT,
      body: '@Atlas first question',
      replyToMessageId: null,
      senderKind: 'person',
      envelopeId: 'env-m1',
      deliveryState: 'sent',
      transport: 'direct_lan',
      createdAt: '2026-12-08T15:00:00.000Z'
    }
    const msg2: PrivateChatMessage = {
      messageId: 'pm-m2',
      peerEndpointId: PEER_ENDPOINT,
      direction: 'outgoing',
      senderEndpointId: 'person:acct_me:primary',
      recipientEndpointId: PEER_ENDPOINT,
      body: '@Kordi second question',
      replyToMessageId: null,
      senderKind: 'person',
      envelopeId: 'env-m2',
      deliveryState: 'sent',
      transport: 'direct_lan',
      createdAt: '2026-12-08T15:00:02.000Z'
    }
    const run1: PrivateBotRunStatus = {
      runId: 'pm-anchor-1',
      botId: 'bot_atlas',
      botName: 'Atlas',
      ownerEndpointId: 'person:acct_me:primary',
      state: 'working',
      stepLabel: 'Checking files',
      triggerMessageId: 'pm-m1',
      startedAt: 1_000,
      updatedAt: '2026-12-08T15:00:01.000Z'
    }
    const run2: PrivateBotRunStatus = {
      runId: 'pm-anchor-2',
      botId: 'bot_kordi',
      botName: 'Kordi',
      ownerEndpointId: PEER_ENDPOINT,
      state: 'working',
      stepLabel: 'Checking logs',
      triggerMessageId: 'pm-m2',
      startedAt: 2_000,
      updatedAt: '2026-12-08T15:00:03.000Z'
    }
    const untriggeredRun: PrivateBotRunStatus = {
      runId: 'pm-bottom-3',
      botId: 'bot_helper',
      botName: 'Helper',
      ownerEndpointId: 'person:acct_me:primary',
      state: 'queued',
      stepLabel: null,
      startedAt: 3_000,
      updatedAt: '2026-12-08T15:00:03.500Z'
    }

    const baseProps = {
      peerName: 'Riya Patel',
      localEndpointId: 'person:acct_me:primary',
      resetKey: `private:${PEER_ENDPOINT}`,
      files: []
    }

    const { container, rerender } = render(
      <TooltipProvider>
        <PrivateModeTimeline
          {...baseProps}
          messages={[msg1, msg2]}
          activeBotRuns={[run1, run2, untriggeredRun]}
        />
      </TooltipProvider>
    )

    const m1El = container.querySelector<HTMLElement>('[data-private-message="pm-m1"]')
    const a1El = container.querySelector<HTMLElement>('[data-anchored-agent-runs="pm-m1"]')
    const m2El = container.querySelector<HTMLElement>('[data-private-message="pm-m2"]')
    const a2El = container.querySelector<HTMLElement>('[data-anchored-agent-runs="pm-m2"]')
    const bottomEl = container.querySelector<HTMLElement>('[data-private-active-bot-runs]')
    expect(m1El && a1El && m2El && a2El && bottomEl).toBeTruthy()
    expect(Boolean(m1El!.compareDocumentPosition(a1El!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true
    )
    expect(Boolean(a1El!.compareDocumentPosition(m2El!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true
    )
    expect(Boolean(m2El!.compareDocumentPosition(a2El!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true
    )
    expect(a1El?.querySelector('[data-agent-run-order]')?.textContent).toBe('Queue 1')
    expect(a2El?.querySelector('[data-agent-run-order]')?.textContent).toBe('Queue 2')
    expect(
      bottomEl?.querySelector('[data-agent-run-item]')?.getAttribute('data-agent-run-item')
    ).toBe('pm-bottom-3')
    expect(bottomEl?.querySelector('[data-agent-run-order]')?.textContent).toBe('Queue 3')

    // Kordi finishes first while Atlas stays anchored under pm-m1 (untriggered run also clears).
    const reply2: PrivateChatMessage = {
      messageId: 'pm-r2',
      peerEndpointId: PEER_ENDPOINT,
      direction: 'incoming',
      senderEndpointId: PEER_ENDPOINT,
      recipientEndpointId: 'person:acct_me:primary',
      body: 'Kordi finished first',
      replyToMessageId: 'pm-m2',
      senderKind: 'bot',
      botMeta: {
        botId: 'bot_kordi',
        botName: 'Kordi',
        ownerEndpointId: PEER_ENDPOINT,
        runId: 'pm-anchor-2'
      },
      envelopeId: 'env-r2',
      deliveryState: 'received',
      transport: 'direct_lan',
      createdAt: '2026-12-08T15:00:04.000Z'
    }
    rerender(
      <TooltipProvider>
        <PrivateModeTimeline
          {...baseProps}
          messages={[msg1, msg2, reply2]}
          activeBotRuns={[run1]}
        />
      </TooltipProvider>
    )

    expect(container.querySelector('[data-anchored-agent-runs="pm-m2"]')).toBeNull()
    const stillA1 = container.querySelector<HTMLElement>('[data-anchored-agent-runs="pm-m1"]')
    expect(stillA1).not.toBeNull()
    expect(stillA1?.querySelector('[data-agent-run-order]')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(WORKING_RUN_EXIT_DURATION_MS + 20)
    })

    // Atlas finishes later: anchored row under pm-m1 smoothly collapses while reply appends after pm-r2.
    const reply1: PrivateChatMessage = {
      messageId: 'pm-r1',
      peerEndpointId: PEER_ENDPOINT,
      direction: 'outgoing',
      senderEndpointId: 'person:acct_me:primary',
      recipientEndpointId: PEER_ENDPOINT,
      body: 'Atlas finished second',
      replyToMessageId: 'pm-m1',
      senderKind: 'bot',
      botMeta: {
        botId: 'bot_atlas',
        botName: 'Atlas',
        ownerEndpointId: 'person:acct_me:primary',
        runId: 'pm-anchor-1'
      },
      envelopeId: 'env-r1',
      deliveryState: 'sent',
      transport: 'direct_lan',
      createdAt: '2026-12-08T15:00:08.000Z'
    }
    rerender(
      <TooltipProvider>
        <PrivateModeTimeline
          {...baseProps}
          messages={[msg1, msg2, reply2, reply1]}
          activeBotRuns={[]}
        />
      </TooltipProvider>
    )

    expect(
      container
        .querySelector('[data-agent-run-exiting="true"]')
        ?.getAttribute('data-agent-run-item')
    ).toBe('pm-anchor-1')
    act(() => {
      vi.advanceTimersByTime(WORKING_RUN_EXIT_DURATION_MS + 20)
    })
    expect(container.querySelector('[data-agent-run-exiting="true"]')).toBeNull()
    expect(container.querySelector('[data-anchored-agent-runs]')).toBeNull()
    expect(container.querySelector('[data-private-active-bot-runs]')).toBeNull()

    const msgIds = [...container.querySelectorAll<HTMLElement>('[data-private-message]')].map(
      (el) => el.getAttribute('data-private-message')
    )
    expect(msgIds).toEqual(['pm-m1', 'pm-m2', 'pm-r2', 'pm-r1'])
  })
})
