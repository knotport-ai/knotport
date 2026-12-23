import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { BotIdSchema, ConversationIdSchema } from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { makeTestBot } from '../bot.test-fixture'
import { resolveTurnToolPolicy } from './non-owner-tool-policy'
import {
  buildSharedBotPendingApproval,
  respondToSharedBotPendingApproval,
  SHARED_BOT_FALLBACK_ALLOW_OPTION_ID,
  SHARED_BOT_FALLBACK_DENY_OPTION_ID,
  SharedBotPendingApprovalRegistry,
  sharedBotPendingApprovals
} from './shared-bot-pending-approvals'

const CONV_A = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
const CONV_B = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334402')
const OWNER_ID = AccountIdSchema.parse('acct_owner_1')
const BOT_ID = BotIdSchema.parse('bot_remember')

function makeApprovalItem(overrides?: Partial<AgentJournalRenderItem>): AgentJournalRenderItem {
  return {
    itemId: 'prompt-1',
    sequence: 1,
    revision: 3,
    observedAt: 1_700_000_000_000,
    body: {
      kind: 'approval',
      title: 'Run a command?',
      toolName: 'Bash',
      detail: 'git status --short',
      options: [
        { id: 'allow-once', label: 'Allow', intent: 'allow_once' },
        { id: 'allow-session', label: 'Allow for session', intent: 'allow_always' },
        { id: 'deny-once', label: 'Deny', intent: 'reject_once' }
      ],
      resolution: {
        state: 'pending',
        selectedOptionId: null,
        resolvedBy: null,
        resolvedAt: null
      }
    },
    ...overrides
  } as AgentJournalRenderItem
}

function makeQuestionItem(): AgentJournalRenderItem {
  return {
    itemId: 'question-1',
    sequence: 2,
    revision: 2,
    observedAt: 1_700_000_000_500,
    body: {
      kind: 'question',
      question: 'Which environment should I deploy to?',
      options: [
        { id: 'staging', label: 'Staging' },
        { id: 'prod', label: 'Production' }
      ],
      questions: [
        {
          id: 'q-env',
          question: 'Which environment should I deploy to?',
          header: 'Deployment target',
          multiSelect: false,
          options: [
            { id: 'staging', label: 'Staging' },
            { id: 'prod', label: 'Production' }
          ],
          freeTextQuestionId: 'q-env',
          freeTextInput: { placeholder: 'Or enter a custom target' }
        }
      ],
      resolution: {
        state: 'pending',
        selectedOptionId: null,
        resolvedBy: null,
        resolvedAt: null
      }
    }
  } as AgentJournalRenderItem
}

describe('SharedBotPendingApprovalRegistry', () => {
  afterEach(() => {
    sharedBotPendingApprovals.clearAll()
    vi.restoreAllMocks()
  })

  it('registers, hydrates without resetting createdAt, filters by conversationId, and clears cleanly', () => {
    const registry = new SharedBotPendingApprovalRegistry()
    const snapshots: number[] = []
    const unsub = registry.subscribe((items) => snapshots.push(items.length))

    const initial = buildSharedBotPendingApproval({
      sessionId: 'bot-group-member-1',
      promptId: 'prompt-1',
      botId: BOT_ID,
      botName: 'Remember anything',
      conversationId: CONV_A,
      runId: 'run-1',
      createdAt: 1_000
    })
    registry.upsert(initial)
    expect(registry.list(CONV_A)).toHaveLength(1)
    expect(registry.list(CONV_B)).toHaveLength(0)

    const hydrated = buildSharedBotPendingApproval({
      sessionId: 'bot-group-member-1',
      promptId: 'prompt-1',
      botId: BOT_ID,
      botName: 'Remember anything',
      conversationId: CONV_A,
      runId: 'run-1',
      item: makeApprovalItem(),
      createdAt: 2_000
    })
    registry.upsert(hydrated)

    const listed = registry.list(CONV_A)
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({
      sessionId: 'bot-group-member-1',
      promptId: 'prompt-1',
      botName: 'Remember anything',
      kind: 'approval',
      title: 'Run a command?',
      detail: 'git status --short',
      toolName: 'Bash',
      createdAt: 1_000
    })
    expect(listed[0]?.options?.map((o) => o.id)).toEqual([
      'allow-once',
      'allow-session',
      'deny-once'
    ])

    registry.upsert(
      buildSharedBotPendingApproval({
        sessionId: 'private-bot-2',
        promptId: 'question-1',
        botId: BOT_ID,
        botName: 'Remember anything',
        conversationId: 'person:acct_peer:primary',
        item: makeQuestionItem(),
        createdAt: 1_500
      })
    )
    expect(registry.list()).toHaveLength(2)
    expect(registry.list('person:acct_peer:primary')[0]).toMatchObject({
      kind: 'question',
      title: 'Which environment should I deploy to?',
      detail: 'Deployment target',
      freeTextQuestionId: 'q-env',
      freeTextPlaceholder: 'Or enter a custom target'
    })

    expect(registry.remove('bot-group-member-1', 'prompt-1')).toBe(true)
    expect(registry.list(CONV_A)).toHaveLength(0)
    expect(registry.clearSession('private-bot-2')).toBe(true)
    expect(registry.list()).toHaveLength(0)
    expect(snapshots).toEqual([1, 1, 2, 1, 0])
    unsub()
  })

  it('delivers approval and question responses through host.respondToPrompt and clears registry on success', async () => {
    const registry = new SharedBotPendingApprovalRegistry()
    const approvalItem = makeApprovalItem()
    const questionItem = makeQuestionItem()

    registry.upsert(
      buildSharedBotPendingApproval({
        sessionId: 'bot-group-member-1',
        promptId: 'prompt-1',
        botId: BOT_ID,
        botName: 'Remember anything',
        conversationId: CONV_A,
        item: approvalItem
      })
    )
    registry.upsert(
      buildSharedBotPendingApproval({
        sessionId: 'bot-group-member-1',
        promptId: 'question-1',
        botId: BOT_ID,
        botName: 'Remember anything',
        conversationId: CONV_A,
        item: questionItem
      })
    )

    const respondToPrompt = vi.fn(async () => ({
      ok: true as const,
      replayed: false,
      value: {
        itemId: 'prompt-1',
        revision: 4,
        resolution: {
          state: 'resolved' as const,
          selectedOptionId: 'allow-once',
          resolvedBy: 'trusted-local:shared-bot-owner:bot-group-member-1',
          resolvedAt: 1_700_000_001_000
        }
      }
    }))
    const fakeHost = {
      deps: {
        store: {
          getConversation: vi.fn(() => ({ currentFence: 7 }))
        }
      },
      currentWork: vi.fn(async () => ({
        working: () => true,
        hasActionablePrompt: () => true,
        actionablePrompts: () => [approvalItem, questionItem]
      })),
      respondToPrompt
    }

    // Fallback __allow__ resolves to the allow_once option on the live journal item.
    const allowRes = await respondToSharedBotPendingApproval(
      {
        sessionId: 'bot-group-member-1',
        promptId: 'prompt-1',
        optionId: SHARED_BOT_FALLBACK_ALLOW_OPTION_ID
      },
      { getHost: () => fakeHost as never, registry, now: () => 1_700_000_001_000 }
    )
    expect(allowRes).toEqual({ ok: true })
    expect(respondToPrompt).toHaveBeenCalledWith(
      { callerKey: 'trusted-local:shared-bot-owner:bot-group-member-1' },
      expect.objectContaining({
        kind: 'approval',
        itemId: 'prompt-1',
        expectedRevision: 3,
        optionId: 'allow-once',
        envelope: expect.objectContaining({
          sessionId: 'bot-group-member-1',
          expectedRuntimeFence: 7
        })
      })
    )
    expect(registry.list(CONV_A).map((entry) => entry.promptId)).toEqual(['question-1'])

    // Free-text question reply submits structured answers.
    const questionRes = await respondToSharedBotPendingApproval(
      {
        sessionId: 'bot-group-member-1',
        promptId: 'question-1',
        textAnswer: 'canary-us'
      },
      { getHost: () => fakeHost as never, registry, now: () => 1_700_000_002_000 }
    )
    expect(questionRes).toEqual({ ok: true })
    expect(respondToPrompt).toHaveBeenLastCalledWith(
      { callerKey: 'trusted-local:shared-bot-owner:bot-group-member-1' },
      expect.objectContaining({
        kind: 'question',
        itemId: 'question-1',
        expectedRevision: 2,
        answers: [{ questionId: 'q-env', optionIds: [], other: 'canary-us' }]
      })
    )
    expect(registry.list(CONV_A)).toHaveLength(0)

    // Fallback __deny__ resolves to reject_once.
    const denyRes = await respondToSharedBotPendingApproval(
      {
        sessionId: 'bot-group-member-1',
        promptId: 'prompt-1',
        optionId: SHARED_BOT_FALLBACK_DENY_OPTION_ID
      },
      { getHost: () => fakeHost as never, registry, now: () => 1_700_000_003_000 }
    )
    expect(denyRes).toEqual({ ok: true })
    expect(respondToPrompt).toHaveBeenLastCalledWith(
      { callerKey: 'trusted-local:shared-bot-owner:bot-group-member-1' },
      expect.objectContaining({
        kind: 'approval',
        optionId: 'deny-once'
      })
    )
  })

  it('removes stale entries when prompt is already gone on host', async () => {
    const registry = new SharedBotPendingApprovalRegistry()
    registry.upsert(
      buildSharedBotPendingApproval({
        sessionId: 'bot-group-member-1',
        promptId: 'prompt-gone',
        botId: BOT_ID,
        botName: 'Remember anything',
        conversationId: CONV_A
      })
    )
    const fakeHost = {
      deps: { store: { getConversation: vi.fn(() => ({ currentFence: 1 })) } },
      currentWork: vi.fn(async () => ({
        working: () => false,
        hasActionablePrompt: () => false,
        actionablePrompts: () => []
      })),
      respondToPrompt: vi.fn()
    }
    const res = await respondToSharedBotPendingApproval(
      {
        sessionId: 'bot-group-member-1',
        promptId: 'prompt-gone',
        optionId: 'allow-once'
      },
      { getHost: () => fakeHost as never, registry }
    )
    expect(res.ok).toBe(false)
    expect(registry.list(CONV_A)).toHaveLength(0)
  })

  it('tracks and clears owner pending approvals across prompt -> clear -> turn completion in desktop-bot-runtime-adapter', async () => {
    const approvalItem = makeApprovalItem()
    let completionSub: {
      onState?: (state: { sessionId: string; pendingPromptIds: string[] }) => void
      onClosed?: (sessionId: string) => void
      emit: (event: unknown) => void
    } | null = null

    const fakeChat = {
      deps: {
        store: {
          getConversation: vi.fn(() => ({ currentFence: 4 })),
          getRecord: vi.fn(() => null)
        }
      },
      publishedWork: vi.fn(() => ({ actionablePrompts: [approvalItem] })),
      currentWork: vi.fn(async () => ({
        working: () => true,
        hasActionablePrompt: () => true,
        actionablePrompts: () => [approvalItem]
      })),
      journalReads: vi.fn(async () => ({
        itemsSince: async () => [],
        turnResult: async () => null
      })),
      subscribeTurnCompletions: vi.fn((sub) => {
        completionSub = sub
        return () => {
          completionSub = null
        }
      }),
      sendMessage: vi.fn(async () => ({ ok: true, replayed: false, value: { turnId: 'turn-1' } })),
      cancel: vi.fn(async () => ({ ok: true }))
    }

    vi.resetModules()
    vi.doMock('../../external-conversations/external-conversation-chat', () => ({
      chatPaneKey: (id: string) => `pane:${id}`,
      runtimeChatHost: () => ({
        current: () => fakeChat,
        ensure: async () => fakeChat,
        onChanged: () => () => {}
      }),
      stopChat: vi.fn(async () => ({ outcome: 'accepted' }))
    }))
    vi.doMock('../../external-conversations/external-conversation-ended-turn', () => ({
      endedTurn: vi.fn(async () => ({ turnBotProse: 'Done!', turnProse: 'Done!' }))
    }))
    vi.doMock('../../runtime/orchestration/turn-delivery/send-agent-turn', () => ({
      sendAgentTurn: vi.fn(async () => ({ kind: 'delivered' }))
    }))
    vi.doMock('../bot-structured-host', () => ({
      requireStructuredHost: vi.fn(async () => null)
    }))

    const { createKnotportRuntimeBotAdapter } = await import('./desktop-bot-runtime-adapter')
    const { sharedBotPendingApprovals: liveRegistry } =
      await import('./shared-bot-pending-approvals')
    liveRegistry.clearAll()

    const fakeRuntime = {
      agentTransitions: {
        subscribe: () => () => {},
        latestRow: () => null
      },
      getOrchestrationDb: () => ({
        recordBotConversationActsFor: vi.fn()
      }),
      setOpenAiDotsSessionLaunchOptions: vi.fn(),
      clearOpenAiDotsSessionLaunchOptions: vi.fn()
    }

    const adapter = createKnotportRuntimeBotAdapter(fakeRuntime as never)
    const bot = makeTestBot({ id: BOT_ID, name: 'Remember anything', agent: 'claude' })
    const policy = resolveTurnToolPolicy({
      conversation_id: CONV_A,
      trigger_message_id: '0193a601-2200-7000-9001-aabbccddeeff' as never,
      trigger_message_sequence: 1,
      bot_id: BOT_ID,
      owner_account_id: OWNER_ID,
      requester_account_id: OWNER_ID,
      requester_display_name: 'Owner',
      is_owner_request: true,
      is_requester_owner_contact: true,
      trigger_kind: 'mention',
      joined_in: false
    })
    const onNeedsOwnerApproval = vi.fn(async () => {})
    const onResumedWorking = vi.fn(async () => {})
    const controller = new AbortController()

    const turnPromise = adapter.runTurn({
      bot,
      sessionId: 'bot-group-member-test-1',
      conversationId: CONV_A,
      conversationKind: 'direct',
      runId: 'run-42',
      prompt: 'Check git status',
      policy,
      signal: controller.signal,
      callbacks: {
        onStepEvent: vi.fn(),
        onNeedsOwnerApproval,
        onWaiting: vi.fn(async () => {}),
        onResumedWorking
      }
    })

    await vi.waitFor(() => {
      expect(completionSub).not.toBeNull()
    })

    const { sharedBotRunSessionId } = await import('./shared-bot-run-sessions')
    expect(sharedBotRunSessionId('run-42', BOT_ID)).toBe('bot-group-member-test-1')

    // 1. Prompt arrives -> registered in owner-local registry immediately.
    completionSub!.emit({
      type: 'prompt',
      prompt: { sessionId: 'bot-group-member-test-1', promptId: 'prompt-1' }
    })

    expect(liveRegistry.list(CONV_A)).toHaveLength(1)
    expect(liveRegistry.list(CONV_A)[0]).toMatchObject({
      sessionId: 'bot-group-member-test-1',
      promptId: 'prompt-1',
      botId: BOT_ID,
      botName: 'Remember anything',
      conversationId: CONV_A,
      runId: 'run-42',
      title: 'Run a command?',
      detail: 'git status --short'
    })
    expect(onNeedsOwnerApproval).toHaveBeenCalledTimes(1)

    // 2. Prompt clears -> removed from registry and onResumedWorking fires.
    completionSub!.onState?.({
      sessionId: 'bot-group-member-test-1',
      pendingPromptIds: []
    })
    expect(liveRegistry.list(CONV_A)).toHaveLength(0)
    expect(onResumedWorking).toHaveBeenCalledTimes(1)

    // 3. Another prompt raised right before turn completes -> cleared on completion.
    completionSub!.emit({
      type: 'prompt',
      prompt: { sessionId: 'bot-group-member-test-1', promptId: 'prompt-1' }
    })
    expect(liveRegistry.list(CONV_A)).toHaveLength(1)

    completionSub!.emit({
      type: 'completion',
      completion: {
        sessionId: 'bot-group-member-test-1',
        outcome: 'success',
        turnId: 'turn-1',
        journalCursor: 10
      }
    })

    const result = await turnPromise
    expect(result.replyText).toBe('Done!')
    expect(liveRegistry.list(CONV_A)).toHaveLength(0)

    vi.doUnmock('../../external-conversations/external-conversation-chat')
    vi.doUnmock('../../external-conversations/external-conversation-ended-turn')
    vi.doUnmock('../../runtime/orchestration/turn-delivery/send-agent-turn')
    vi.doUnmock('../bot-structured-host')
  })
})
