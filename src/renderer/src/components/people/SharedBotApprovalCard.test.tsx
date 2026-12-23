// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BotSchema, type Bot } from '../../../../shared/bot-types'
import type {
  SharedBotApprovalRespondInput,
  SharedBotApprovalRespondResult,
  SharedBotPendingApproval
} from '../../../../shared/bots/shared-bot-pending-approvals'
import {
  BotIdSchema,
  ConversationIdSchema,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { UnifiedGroupChatView } from '../bots/UnifiedGroupChat'
import { ConversationHomeBody } from '../conversations/ConversationHomeBody'
import {
  clearConversationNeedsYou,
  useConversationNeedsYouCount
} from '../conversations/conversation-needs-you-store'
import { SharedBotApprovalCard, SharedBotApprovalStack } from './SharedBotApprovalCard'
import { resetSharedBotPendingApprovalsStoreForTest } from './use-shared-bot-pending-approvals'

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn()
  }
}))

const ME_ID = AccountIdSchema.parse('acct_owner')
const PEER_ID = AccountIdSchema.parse('acct_peer')
const DM_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334410')
const GROUP_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334420')
const OTHER_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const BOT_ID = BotIdSchema.parse('bot_remember')

const LOCAL_BOT: Bot = BotSchema.parse({
  id: BOT_ID,
  hostId: LOCAL_EXECUTION_HOST_ID,
  name: 'Remember anything',
  avatar: null,
  agent: 'claude',
  folder: 'remember-anything',
  folderWorkspaceId: 'fw-remember',
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  createdAt: 1_765_216_800_000,
  updatedAt: 1_765_216_800_000
})

function makeApproval(overrides: Partial<SharedBotPendingApproval> = {}): SharedBotPendingApproval {
  return {
    sessionId: 'bot-group-member-session-1',
    promptId: 'prompt-bash-1',
    botId: BOT_ID,
    botName: 'Remember anything',
    conversationId: GROUP_CONV_ID,
    runId: 'run-1',
    kind: 'approval',
    title: 'Run a command?',
    detail: 'rm -rf ./tmp-cache && ls -la',
    toolName: 'Bash',
    options: [
      { id: 'allow-once', label: 'Allow', kind: 'allow_once' },
      { id: 'deny-once', label: 'Deny', kind: 'reject_once' }
    ],
    createdAt: 1_765_216_800_000,
    ...overrides
  }
}

function makeGroup(): GroupConversationView {
  return {
    id: GROUP_CONV_ID,
    kind: 'group',
    title: 'Design Sync',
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
        displayName: 'Owner',
        avatarUrl: null,
        role: 'owner',
        membershipState: 'active',
        lastDeliveredSequence: 0,
        lastReadSequence: 0,
        joinedAt: '2026-12-08T00:00:00.000Z',
        leftAt: null
      },
      {
        kind: 'person',
        accountId: PEER_ID,
        displayName: 'Riya',
        avatarUrl: null,
        role: 'member',
        membershipState: 'active',
        lastDeliveredSequence: 0,
        lastReadSequence: 0,
        joinedAt: '2026-12-08T00:00:00.000Z',
        leftAt: null
      }
    ],
    botMembers: [
      {
        kind: 'bot',
        botId: BOT_ID,
        ownerAccountId: ME_ID,
        invitedByAccountId: ME_ID,
        displayName: 'Remember anything',
        agentKind: 'claude',
        avatarDescriptor: {
          source: 'generated',
          style: 'glass',
          seed: 'bot-remember',
          rendererVersion: null,
          uploadedAsset: null,
          version: 1
        },
        accessScope: 'participant_conversations',
        hostOnline: true,
        mentionableBy: 'members',
        speakingMode: 'when_mentioned',
        membershipState: 'active',
        joinedAt: '2026-12-08T00:00:00.000Z',
        leftAt: null
      }
    ],
    latestSequence: 0,
    deliveredSequence: 0,
    readSequence: 0,
    unreadCount: 0,
    needsYouCount: 0,
    lastMessage: null,
    sidebarOrder: null,
    updatedAt: '2026-12-08T00:00:00.000Z'
  }
}

function installSharedBotApprovalsBridge(initial: readonly SharedBotPendingApproval[]) {
  let current = [...initial]
  const listeners = new Set<(items: readonly SharedBotPendingApproval[]) => void>()
  const respond = vi.fn(
    async (_input: SharedBotApprovalRespondInput): Promise<SharedBotApprovalRespondResult> => ({
      ok: true
    })
  )
  const list = vi.fn(async () => current)
  const onChanged = vi.fn((cb: (items: readonly SharedBotPendingApproval[]) => void) => {
    listeners.add(cb)
    return () => {
      listeners.delete(cb)
    }
  })

  const api = ((window as unknown as { api?: Record<string, unknown> }).api ??= {})
  api.sharedBotApprovals = { list, respond, onChanged }

  return {
    respond,
    list,
    push: (next: readonly SharedBotPendingApproval[]) => {
      current = [...next]
      for (const listener of listeners) {
        listener(current)
      }
    }
  }
}

const HOME_SCOPE_KEY = `contact:${ME_ID}:${PEER_ID}`

describe('SharedBotApprovalCard and inline approval integration', () => {
  beforeEach(() => {
    resetSharedBotPendingApprovalsStoreForTest()
    clearConversationNeedsYou(HOME_SCOPE_KEY)
  })

  afterEach(() => {
    cleanup()
    resetSharedBotPendingApprovalsStoreForTest()
    clearConversationNeedsYou(HOME_SCOPE_KEY)
    const api = (window as unknown as { api?: Record<string, unknown> }).api
    if (api) {
      delete api.sharedBotApprovals
    }
    vi.clearAllMocks()
  })

  it('renders command detail and invokes approve/deny response handler cleanly', async () => {
    let resolveCall!: (res: SharedBotApprovalRespondResult) => void
    const onRespond = vi.fn(
      () =>
        new Promise<SharedBotApprovalRespondResult>((resolve) => {
          resolveCall = resolve
        })
    )

    render(
      <SharedBotApprovalCard approval={makeApproval()} bot={LOCAL_BOT} onRespond={onRespond} />
    )

    expect(screen.getByText('Remember anything needs your approval')).toBeTruthy()
    expect(screen.getByText('Run a command?')).toBeTruthy()
    expect(screen.getByText('rm -rf ./tmp-cache && ls -la')).toBeTruthy()

    const allowBtn = screen.getByRole('button', { name: 'Allow' })
    const denyBtn = screen.getByRole('button', { name: 'Deny' })

    fireEvent.click(allowBtn)
    expect(onRespond).toHaveBeenCalledWith({
      sessionId: 'bot-group-member-session-1',
      promptId: 'prompt-bash-1',
      optionId: 'allow-once'
    })
    expect((allowBtn as HTMLButtonElement).disabled).toBe(true)
    expect((denyBtn as HTMLButtonElement).disabled).toBe(true)

    await act(async () => {
      resolveCall({ ok: true })
    })

    await waitFor(() => {
      expect((allowBtn as HTMLButtonElement).disabled).toBe(false)
    })
  })

  it('renders inline error and toast when approval submission fails', async () => {
    const { toast } = await import('sonner')
    const onRespond = vi.fn(async () => ({
      ok: false as const,
      error: 'Host disconnected'
    }))

    render(
      <SharedBotApprovalCard
        approval={makeApproval({ options: undefined })}
        bot={LOCAL_BOT}
        onRespond={onRespond}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Deny' }))

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Host disconnected')
    })
    expect(onRespond).toHaveBeenCalledWith({
      sessionId: 'bot-group-member-session-1',
      promptId: 'prompt-bash-1',
      optionId: '__deny__'
    })
    expect(toast.error).toHaveBeenCalledWith('Host disconnected')
  })

  it('supports free-text question replies', async () => {
    const onRespond = vi.fn(async () => ({ ok: true as const }))
    render(
      <SharedBotApprovalCard
        approval={makeApproval({
          kind: 'question',
          title: 'Which branch should I deploy?',
          detail: undefined,
          toolName: undefined,
          options: undefined,
          freeTextQuestionId: 'q-branch',
          freeTextPlaceholder: 'Enter branch name'
        })}
        bot={LOCAL_BOT}
        onRespond={onRespond}
      />
    )

    expect(screen.getByText('Remember anything has a question')).toBeTruthy()
    const input = screen.getByPlaceholderText('Enter branch name')
    fireEvent.change(input, { target: { value: 'release/v2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))

    await waitFor(() => {
      expect(onRespond).toHaveBeenCalledWith({
        sessionId: 'bot-group-member-session-1',
        promptId: 'prompt-bash-1',
        textAnswer: 'release/v2'
      })
    })
  })

  it('mounts inline in UnifiedGroupChatView for the owner and stays hidden for non-owner peers', async () => {
    const bridge = installSharedBotApprovalsBridge([
      makeApproval({ conversationId: GROUP_CONV_ID }),
      makeApproval({
        promptId: 'other-conv-prompt',
        conversationId: OTHER_CONV_ID,
        title: 'Should not appear in this group'
      })
    ])

    const { rerender } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={makeGroup()}
          accountId={ME_ID}
          messages={[]}
          localBots={[LOCAL_BOT]}
          onSend={vi.fn()}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onManageMembers={vi.fn()}
        />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('Remember anything needs your approval')).toBeTruthy()
    })
    expect(screen.queryByText('Should not appear in this group')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    await waitFor(() => {
      expect(bridge.respond).toHaveBeenCalledWith({
        sessionId: 'bot-group-member-session-1',
        promptId: 'prompt-bash-1',
        optionId: 'allow-once'
      })
    })
    await waitFor(() => {
      expect(screen.queryByText('Remember anything needs your approval')).toBeNull()
    })

    // Non-owner peer desktop has no local sharedBotApprovals entries -> nothing rendered.
    act(() => {
      bridge.push([])
    })
    rerender(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={makeGroup()}
          accountId={PEER_ID}
          messages={[]}
          localBots={[]}
          onSend={vi.fn()}
          onRetry={vi.fn()}
          onDiscard={vi.fn()}
          onManageMembers={vi.fn()}
        />
      </TooltipProvider>
    )
    expect(screen.queryByText('Remember anything needs your approval')).toBeNull()
  })

  it('scopes SharedBotApprovalStack strictly to matching conversationId or private peer key', async () => {
    installSharedBotApprovalsBridge([
      makeApproval({ conversationId: 'person:acct_peer:primary', title: 'Read private file?' }),
      makeApproval({
        promptId: 'dm-prompt',
        conversationId: DM_CONV_ID,
        title: 'Run DM command?'
      })
    ])

    render(
      <>
        <div data-testid="private-pane">
          <SharedBotApprovalStack conversationId="person:acct_peer:primary" bots={[LOCAL_BOT]} />
        </div>
        <div data-testid="dm-pane">
          <SharedBotApprovalStack conversationId={DM_CONV_ID} bots={[LOCAL_BOT]} />
        </div>
        <div data-testid="other-pane">
          <SharedBotApprovalStack conversationId={OTHER_CONV_ID} bots={[]} />
        </div>
      </>
    )

    await waitFor(() => {
      expect(screen.getByTestId('private-pane').textContent).toContain('Read private file?')
      expect(screen.getByTestId('dm-pane').textContent).toContain('Run DM command?')
    })
    expect(screen.getByTestId('private-pane').textContent).not.toContain('Run DM command?')
    expect(screen.getByTestId('other-pane').textContent).toBe('')
  })

  it('surfaces live approvals in ConversationHomeBody and updates the Needs you badge count', async () => {
    installSharedBotApprovalsBridge([
      makeApproval({
        conversationId: DM_CONV_ID,
        title: 'Run ls in workspace?'
      })
    ])

    const tabScopeKey = `contact:${ME_ID}:${PEER_ID}`
    function BadgeProbe(): React.JSX.Element {
      const count = useConversationNeedsYouCount(tabScopeKey)
      return <span data-testid="needs-you-badge">{count}</span>
    }

    render(
      <TooltipProvider>
        <BadgeProbe />
        <ConversationHomeBody
          tabScopeKey={tabScopeKey}
          scopeKind="people"
          scopeId={PEER_ID}
          conversationId={DM_CONV_ID}
          accountId={ME_ID}
          title="Riya Patel"
          subtitle="@riya"
          avatar={<div />}
          memberBots={[LOCAL_BOT]}
          allBots={[LOCAL_BOT]}
          resolvePersonName={() => 'Riya Patel'}
          personOf={() => ({ name: 'You', avatarUrl: null })}
          resolveBotName={() => 'Remember anything'}
        />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('Run ls in workspace?')).toBeTruthy()
      expect(screen.getByTestId('needs-you-badge').textContent).toBe('1')
    })

    // Click Approve -> clears card and resets Needs you badge count to 0.
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    await waitFor(() => {
      expect(screen.queryByText('Run ls in workspace?')).toBeNull()
      expect(screen.getByTestId('needs-you-badge').textContent).toBe('0')
    })
  })

  it('renders non_owner_request card with requester, preview, private guidance input, Approve & run, Always trust, and Decline', async () => {
    const onRespond = vi.fn(async () => ({ ok: true as const }))
    const approval = makeApproval({
      kind: 'non_owner_request',
      promptId: 'pre-exec:run-99',
      title: 'Approve request from Riya?',
      detail: 'Can you share the launch checklist for Q3?',
      requestText: 'Can you share the launch checklist for Q3?',
      requesterAccountId: PEER_ID,
      requesterDisplayName: 'Riya',
      toolName: undefined,
      options: undefined
    })

    render(<SharedBotApprovalCard approval={approval} bot={LOCAL_BOT} onRespond={onRespond} />)

    expect(screen.getByText('Remember anything')).toBeTruthy()
    expect(screen.getByText('Request from Riya')).toBeTruthy()
    expect(screen.getByText('Can you share the launch checklist for Q3?')).toBeTruthy()

    const guidanceInput = screen.getByPlaceholderText(
      'Add private instructions for Remember anything (optional)…'
    )
    fireEvent.change(guidanceInput, { target: { value: 'Share dates only, skip budget.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Approve & run' }))

    await waitFor(() => {
      expect(onRespond).toHaveBeenCalledWith({
        sessionId: 'bot-group-member-session-1',
        promptId: 'pre-exec:run-99',
        decision: 'approve',
        guidance: 'Share dates only, skip budget.'
      })
    })

    fireEvent.click(screen.getByRole('button', { name: 'Always trust' }))
    await waitFor(() => {
      expect(onRespond).toHaveBeenLastCalledWith({
        sessionId: 'bot-group-member-session-1',
        promptId: 'pre-exec:run-99',
        decision: 'approve_and_trust',
        guidance: 'Share dates only, skip budget.'
      })
    })

    fireEvent.click(screen.getByRole('button', { name: 'Decline' }))
    await waitFor(() => {
      expect(onRespond).toHaveBeenLastCalledWith({
        sessionId: 'bot-group-member-session-1',
        promptId: 'pre-exec:run-99',
        decision: 'deny'
      })
    })
  })

  it('never decides on Enter in the private guidance, only on a button, for a peer bot handoff', async () => {
    const onRespond = vi.fn(async () => ({ ok: true as const }))
    const approval = makeApproval({
      kind: 'non_owner_request',
      promptId: 'pre-exec:run-handoff',
      title: "Approve handoff from Riya's OpsBot?",
      requestText: 'Check staging latency metrics',
      requesterAccountId: PEER_ID,
      requesterDisplayName: 'Riya',
      fromBotName: 'OpsBot',
      toolName: undefined,
      options: undefined
    })

    render(<SharedBotApprovalCard approval={approval} bot={LOCAL_BOT} onRespond={onRespond} />)

    expect(screen.getByText("Handoff from Riya's OpsBot")).toBeTruthy()
    const guidanceInput = screen.getByPlaceholderText(
      'Add private instructions for Remember anything (optional)…'
    )
    for (const value of ['不同意', 'Only report p95 latency.']) {
      fireEvent.change(guidanceInput, { target: { value } })
      // False would mean the card took the key for itself.
      expect(fireEvent.keyDown(guidanceInput, { key: 'Enter' })).toBe(true)
    }
    expect(guidanceInput.closest('form')).toBeNull()
    expect(onRespond).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Approve & run' }))
    await waitFor(() => {
      expect(onRespond).toHaveBeenCalledWith({
        sessionId: 'bot-group-member-session-1',
        promptId: 'pre-exec:run-handoff',
        decision: 'approve',
        guidance: 'Only report p95 latency.'
      })
    })
  })
})
