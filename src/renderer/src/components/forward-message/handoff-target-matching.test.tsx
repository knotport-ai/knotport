// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentSessionContinuationDialog } from '@/components/agent-session-continuation/AgentSessionContinuationDialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import {
  clearPersistedConversationAssociatedTabs,
  conversationOriginKey
} from '@/store/slices/ui/conversation-associated-tabs'
import { BotSchema, type Bot } from '../../../../shared/bot-types'
import { ConversationIdSchema } from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { botRefKey } from '@/lib/bot-hosts'
import { matchHandoffTargets } from './handoff-target-matching'

const launchContinuationMock = vi.fn()

vi.mock('@/lib/agent-session/launch/continuation/launch-agent-session-continuation', () => ({
  launchAgentSessionContinuationWithResult: (args: unknown) => launchContinuationMock(args)
}))

vi.mock('@/components/agent/launch-menu/use-new-tab-agent-menu-rows', () => ({
  useAgentMenuObservation: () => ({
    detection: {
      detectedIds: ['claude', 'codex', 'antigravity'],
      detectionFailed: false,
      needsServerUpdate: false
    },
    model: {
      state: 'settled' as const,
      rows: [
        { agent: 'claude', kind: 'chat' },
        { agent: 'codex', kind: 'chat' },
        { agent: 'antigravity', kind: 'chat' }
      ]
    },
    selectionFor: (agent: string) => ({
      ready: true,
      cli: true,
      choice: {
        route: 'structured-native-chat' as const,
        agent,
        executionHostId: LOCAL_EXECUTION_HOST_ID
      }
    })
  })
}))

vi.mock('@/lib/agent-session/launch/inventory/host-chat-program', () => ({
  agentsOfferedForLaunch: () => ['claude', 'codex', 'antigravity']
}))

vi.mock('@/components/agent/AgentLaunchPicker', () => ({
  AgentLaunchPicker: ({
    agent,
    onPick
  }: {
    agent: string | null
    onPick: (agent: 'claude' | 'codex' | 'antigravity') => void
  }) => (
    <div data-mock-agent-picker="" data-selected-agent={agent ?? ''}>
      <button type="button" onClick={() => onPick('codex')}>
        Pick Codex
      </button>
      <button type="button" onClick={() => onPick('claude')}>
        Pick Claude
      </button>
    </div>
  )
}))

const ME_ID = AccountIdSchema.parse('acct_self')
const GROUP_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334488')

beforeEach(() => {
  clearPersistedConversationAssociatedTabs()
  launchContinuationMock.mockReset()
  launchContinuationMock.mockResolvedValue({
    launched: true,
    tabId: 'agent-session:handoff-sess-1',
    sessionId: 'handoff-sess-1'
  })
  useAppStore.setState(useAppStore.getInitialState(), true)
})

afterEach(() => {
  cleanup()
  clearPersistedConversationAssociatedTabs()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function makeBot(overrides: Partial<Bot> & { id: string; name: string; agent: Bot['agent'] }): Bot {
  return BotSchema.parse({
    hostId: LOCAL_EXECUTION_HOST_ID,
    avatar: null,
    folder: overrides.folder ?? overrides.id,
    folderWorkspaceId: overrides.folderWorkspaceId ?? `fw-${overrides.id}`,
    paused: overrides.paused ?? false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  })
}

const SESSION_WORKSPACE = {
  worktreeId: 'repo-1::/src/knotport',
  workspacePath: '/src/knotport'
}

describe('Smart Handoff Bot & Worker matching', () => {
  const kordi = makeBot({
    id: 'bot-kordi',
    name: 'kordi',
    agent: 'codex',
    folder: 'kordi-workspace',
    folderWorkspaceId: 'fw-kordi'
  })
  const nextknotport = makeBot({
    id: 'bot-nextknotport',
    name: 'nextknotport',
    agent: 'antigravity',
    folder: 'nextknotport',
    folderWorkspaceId: 'fw-nextknotport'
  })
  const billingBot = makeBot({
    id: 'bot-billing',
    name: 'Billing Helper',
    agent: 'claude',
    folder: 'billing',
    folderWorkspaceId: 'fw-billing'
  })

  it('picks the best-matching Bot when mentioned in the message regardless of Bot default runtime', () => {
    const result = matchHandoffTargets({
      messageText: 'Hey @nextknotport please investigate the People sidebar tab parity issue',
      senderName: 'Riya Patel',
      sourceLabel: 'Riya Patel',
      bots: [billingBot, kordi, nextknotport],
      sessionWorkerWorkspace: SESSION_WORKSPACE
    })

    expect(result.recommendedTargetId).toBe(botRefKey(nextknotport))
    expect(result.bots[0]!.bot.id).toBe('bot-nextknotport')
    expect(result.bots[0]!.matchReason).toBe('mentioned')
    expect(result.bots[0]!.worktreeId).toBe(folderWorkspaceKey('fw-nextknotport'))
  })

  it('picks the Bot that authored the message or belongs to the originating conversation', () => {
    const fromKordi = matchHandoffTargets({
      messageText: 'Drafted the rollout notes for v3 standard.',
      senderName: 'kordi',
      senderBotId: 'bot-kordi',
      sourceLabel: 'Release sync',
      bots: [billingBot, nextknotport, kordi],
      sessionWorkerWorkspace: SESSION_WORKSPACE
    })

    expect(fromKordi.recommendedTargetId).toBe(botRefKey(kordi))
    expect(fromKordi.bots[0]!.matchReason).toBe('sender')

    const memberMatch = matchHandoffTargets({
      messageText: 'Can you summarize our open action items?',
      senderName: 'C UFishAI',
      sourceLabel: 'C UFishAI & nextknotport',
      conversationBotIds: ['bot-nextknotport'],
      conversationBotNames: ['nextknotport'],
      bots: [billingBot, kordi, nextknotport],
      sessionWorkerWorkspace: SESSION_WORKSPACE
    })

    expect(memberMatch.recommendedTargetId).toBe(botRefKey(nextknotport))
    expect(memberMatch.bots[0]!.matchReason).toBe('conversation-member')
  })

  it('matches Bots by SOUL specialty keywords when no name is explicitly mentioned', () => {
    const purposes = new Map<string, string>([
      [botRefKey(billingBot), 'Handles Stripe invoices, subscriptions, and refund reconciliation.'],
      [botRefKey(kordi), 'Coordinates mobile simulator builds and release branches.']
    ])

    const result = matchHandoffTargets({
      messageText: 'Customer asked about their Stripe refund and monthly invoice discrepancy.',
      senderName: 'Riya Patel',
      sourceLabel: 'Riya Patel',
      bots: [kordi, billingBot],
      purposes,
      sessionWorkerWorkspace: SESSION_WORKSPACE
    })

    expect(result.recommendedTargetId).toBe(botRefKey(billingBot))
    expect(result.bots[0]!.matchReason).toBe('specialty')
  })

  it('recommends Dedicated session worker when no Bot matches so tasks never dump under an unrelated Bot by runtime', () => {
    const result = matchHandoffTargets({
      messageText: 'Let us grab coffee near Market Street at 3pm.',
      senderName: 'Riya Patel',
      sourceLabel: 'Riya Patel',
      bots: [billingBot, kordi, nextknotport],
      sessionWorkerWorkspace: SESSION_WORKSPACE
    })

    expect(result.recommendedTargetId).toBe('session-worker')
    expect(result.sessionWorker.worktreeId).toBe(SESSION_WORKSPACE.worktreeId)
  })

  it('keeps the matched Bot locked when switching runtime in AgentSessionContinuationDialog and attaches the handoff tab to the originating Group', async () => {
    const origin = {
      kind: 'group' as const,
      accountId: ME_ID,
      originId: GROUP_ID,
      conversationId: GROUP_ID
    }
    const originKey = conversationOriginKey(origin)
    const messageText = 'Hey @nextknotport please audit the sidebar tab status tree'
    const targets = matchHandoffTargets({
      messageText,
      senderName: 'C UFishAI',
      sourceLabel: 'C UFishAI & nextknotport',
      conversationBotIds: [nextknotport.id],
      conversationBotNames: [nextknotport.name],
      bots: [billingBot, kordi, nextknotport],
      sessionWorkerWorkspace: SESSION_WORKSPACE
    })

    act(() => {
      useAppStore.getState().openGroupChat({ accountId: ME_ID, conversationId: GROUP_ID })
    })

    const onOpenChange = vi.fn()
    render(
      <TooltipProvider>
        <AgentSessionContinuationDialog
          open
          request={{
            source: {
              sourceKind: 'chat',
              sourceAgent: null,
              sourceTitle: 'C UFishAI & nextknotport',
              sourceWorkingDirectory: '/src/knotport',
              capturedText: `C UFishAI: ${messageText}`
            },
            worktreeId: folderWorkspaceKey('fw-nextknotport'),
            workspacePath: 'nextknotport',
            initialCwd: 'nextknotport',
            launchSource: 'native_chat'
          }}
          handoffContext={{ origin, targets, messageText }}
          onOpenChange={onOpenChange}
        />
      </TooltipProvider>
    )

    // Switch runtime to Codex (which matches kordi's default agent, NOT nextknotport's).
    fireEvent.click(screen.getByRole('button', { name: 'Pick Codex' }))

    // Start session: must still route to nextknotport's workspace (NOT kordi!) and attach to the Group.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start session' }))
    })

    expect(launchContinuationMock).toHaveBeenCalledTimes(1)
    const launchArgs = launchContinuationMock.mock.calls[0]![0] as {
      agent: string
      worktreeId: string
      activate?: boolean
    }
    expect(launchArgs.agent).toBe('codex')
    expect(launchArgs.worktreeId).toBe(folderWorkspaceKey('fw-nextknotport'))
    expect(launchArgs.activate).toBe(false)

    const state = useAppStore.getState()
    expect(state.activeView).toBe('group-chat')
    const attached = state.conversationAssociatedTabsByKey[originKey] ?? []
    expect(attached).toHaveLength(1)
    expect(attached[0]!.source).toBe('handoff')
    expect(attached[0]!.botId).toBe('bot-nextknotport')
    expect(attached[0]!.botName).toBe('nextknotport')
    expect(attached[0]!.agent).toBe('codex')
    expect(state.activeAssociatedTabByConversation[originKey]).toBe(attached[0]!.id)
  })
})
