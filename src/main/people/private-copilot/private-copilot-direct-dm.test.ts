import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildPrivateCopilotPrompt,
  createDefaultPrivateCopilotEvaluator,
  parsePrivateCopilotDecision,
  shouldEvaluateIncomingMessage
} from './private-copilot-evaluator'
import {
  ACCOUNT_A,
  ACCOUNT_B,
  BOT_LOCAL_ID,
  createPrivateCopilotHarness,
  DIRECT_DM_ID,
  flushMicrotasks,
  makeChatSnapshot,
  makeIncomingMessage,
  PEER_C
} from './private-copilot-test-harness'

// Bilingual CJK test phrases kept as unicode escapes to preserve ASCII-only source hygiene.
const ZH_MEETING_QUESTION = '\u660e\u5929\u4e0b\u5348\u5f00\u4f1a\u5417'
const ZH_REVIEW_PR = '\u5e2e\u6211\u770b\u4e0b\u8fd9\u4e2a PR'
const ZH_BURST_1 = '\u5728\u5417'
const ZH_BURST_2 = '\u95ee\u4e2a\u4e8b'
const ZH_BURST_3 = '\u5468\u56db\u6539\u5468\u4e94\u53ef\u4ee5\u5417'
const ZH_OWNER_PROMISE = '\u6211\u665a\u70b9\u628a\u62a5\u4ef7\u53d1\u4f60'
const ZH_OWNER_CASUAL = '\u597d\u7684\uff0c\u6536\u5230\u4e86'
const ZH_PUNCT_ONLY = '\uff1f\uff1f\uff1f\u3002\u3002'

describe('1:1 human DM — structural pre-filter, autonomous evaluation, bursts, self-commitments & cross-account isolation', () => {
  let cleanups: (() => void)[] = []
  afterEach(() => {
    for (const fn of cleanups) {
      fn()
    }
    cleanups = []
    vi.restoreAllMocks()
  })

  const makeHarness = (...args: Parameters<typeof createPrivateCopilotHarness>) => {
    const h = createPrivateCopilotHarness(...args)
    cleanups.push(h.cleanup)
    return h
  }

  it('uses a strictly structural pre-filter without hardcoded keyword/length rules and never fabricates canned fallback cards', async () => {
    // Concise human messages in any language (including owner messages) are passed to the agent
    expect(shouldEvaluateIncomingMessage(makeIncomingMessage({ body: ZH_BURST_1 }))).toBe(true)
    expect(shouldEvaluateIncomingMessage(makeIncomingMessage({ body: ZH_MEETING_QUESTION }))).toBe(
      true
    )
    expect(shouldEvaluateIncomingMessage(makeIncomingMessage({ body: ZH_REVIEW_PR }))).toBe(true)
    expect(shouldEvaluateIncomingMessage(makeIncomingMessage({ body: '3pm?' }))).toBe(true)
    expect(shouldEvaluateIncomingMessage(makeIncomingMessage({ body: 'PR #42' }))).toBe(true)
    expect(
      shouldEvaluateIncomingMessage(
        makeIncomingMessage({ senderId: ACCOUNT_A, body: ZH_OWNER_PROMISE })
      )
    ).toBe(true)

    // Strictly structural skips ONLY: deleted, bot/system, non-text, empty/whitespace, punctuation/emoji-only
    expect(
      shouldEvaluateIncomingMessage(makeIncomingMessage({ deletedAt: '2026-01-01T00:11:00.000Z' }))
    ).toBe(false)
    expect(
      shouldEvaluateIncomingMessage(
        makeIncomingMessage({ senderKind: 'bot', senderBotId: BOT_LOCAL_ID, kind: 'bot_reply' })
      )
    ).toBe(false)
    expect(shouldEvaluateIncomingMessage(makeIncomingMessage({ senderKind: 'system' }))).toBe(false)
    expect(shouldEvaluateIncomingMessage(makeIncomingMessage({ kind: 'event' }))).toBe(false)
    expect(shouldEvaluateIncomingMessage(makeIncomingMessage({ body: '   \n\t ' }))).toBe(false)
    expect(shouldEvaluateIncomingMessage(makeIncomingMessage({ body: '👍😂🙏' }))).toBe(false)
    expect(shouldEvaluateIncomingMessage(makeIncomingMessage({ body: ZH_PUNCT_ONLY }))).toBe(false)
    expect(shouldEvaluateIncomingMessage(makeIncomingMessage({ body: '!!! ... ???' }))).toBe(false)

    // When no signed-in model is available, default evaluator returns skip cleanly (zero canned templates)
    const defaultEvaluator = createDefaultPrivateCopilotEvaluator({ getSettings: () => null })
    const result = await defaultEvaluator({
      accountId: ACCOUNT_A,
      conversationId: DIRECT_DM_ID,
      conversationKind: 'direct',
      conversationTitle: 'Gamma',
      triggerKind: 'incoming',
      message: makeIncomingMessage({ conversationId: DIRECT_DM_ID, body: ZH_MEETING_QUESTION }),
      senderName: 'Gamma',
      recentMessages: [],
      memoryExcerpt: null,
      ownerMemoryExcerpt: null,
      signal: new AbortController().signal
    })
    expect(result).toEqual({ action: 'skip' })
  })

  it('coalesces rapid burst messages with owner MEMORY.md into one autonomous evaluation, dedupes all burst keys, and cancels pending bursts on fence', async () => {
    const h = makeHarness({
      burstDebounceMs: 35,
      readOwnerMemory: async () => 'Project Atlas demo is currently scheduled for Thursday 3pm.',
      evaluator: async (input) => ({
        action: 'suggest',
        title: 'Reschedule Atlas demo to Friday',
        summary: 'Gamma asked to move the Thursday demo to Friday.',
        evidence: input.burstMessages?.map((m) => m.body).join(' / ') ?? input.message.body,
        suggestedScope: 'Check Friday calendar slots and confirm Atlas demo reschedule.',
        draftReply: 'Friday works for the Atlas demo — how about 3pm?'
      })
    })
    h.service.setConfig({ conversationId: DIRECT_DM_ID, enabled: true })

    const burst = [
      makeIncomingMessage({
        conversationId: DIRECT_DM_ID,
        clientId: '0193a600-0001-7000-8000-000000001101',
        serverId: '0193a600-1001-7000-8000-000000001101',
        serverSeq: 6,
        body: ZH_BURST_1
      }),
      makeIncomingMessage({
        conversationId: DIRECT_DM_ID,
        clientId: '0193a600-0001-7000-8000-000000001102',
        serverId: '0193a600-1001-7000-8000-000000001102',
        serverSeq: 7,
        body: ZH_BURST_2
      }),
      makeIncomingMessage({
        conversationId: DIRECT_DM_ID,
        clientId: '0193a600-0001-7000-8000-000000001103',
        serverId: '0193a600-1001-7000-8000-000000001103',
        serverSeq: 8,
        body: ZH_BURST_3
      })
    ]
    h.service.handleChatEvent({
      snapshot: h.getSnapshot(),
      touchedConversationIds: [DIRECT_DM_ID],
      pushedMessages: burst
    })
    // Still within debounce window -> zero evaluations yet
    expect(h.evaluatorSpy).not.toHaveBeenCalled()

    await new Promise((resolve) => setTimeout(resolve, 75))
    expect(h.evaluatorSpy).toHaveBeenCalledTimes(1)
    const callInput = h.evaluatorSpy.mock.calls[0]?.[0]
    expect(callInput?.burstMessages).toHaveLength(3)
    expect(callInput?.ownerMemoryExcerpt).toContain('Project Atlas demo')

    const snap = h.service.snapshot()
    if (snap.status !== 'ready') {
      throw new Error('Expected ready snapshot')
    }
    const suggestions = snap.conversations[DIRECT_DM_ID]!.suggestions
    expect(suggestions).toHaveLength(1)
    expect(suggestions[0]!.sourceLink).toContain(
      `knotport://people/direct/${DIRECT_DM_ID}/message/`
    )

    // Replaying any of the 3 burst messages produces zero new evaluations (atomic dedupe)
    h.service.handleChatEvent({
      snapshot: h.getSnapshot(),
      touchedConversationIds: [DIRECT_DM_ID],
      pushedMessages: burst
    })
    await new Promise((resolve) => setTimeout(resolve, 75))
    expect(h.evaluatorSpy).toHaveBeenCalledTimes(1)

    // Pending burst is immediately canceled on pause (zero late evaluations fire)
    h.service.handleChatEvent({
      snapshot: h.getSnapshot(),
      touchedConversationIds: [DIRECT_DM_ID],
      pushedMessages: [
        makeIncomingMessage({
          conversationId: DIRECT_DM_ID,
          clientId: '0193a600-0001-7000-8000-000000001104',
          serverId: '0193a600-1001-7000-8000-000000001104',
          serverSeq: 9,
          body: ZH_MEETING_QUESTION
        })
      ]
    })
    h.service.setConfig({ conversationId: DIRECT_DM_ID, paused: true })
    await new Promise((resolve) => setTimeout(resolve, 75))
    expect(h.evaluatorSpy).toHaveBeenCalledTimes(1)
  })

  it('passes owner messages to autonomous evaluation, strips draftReply on owner commitments, and lets the agent skip casual owner chatter', async () => {
    const h = makeHarness({
      evaluator: async (input) => {
        if (input.message.body === ZH_OWNER_CASUAL) {
          return { action: 'skip' }
        }
        return {
          action: 'suggest',
          title: 'Send quote to Gamma',
          summary: 'You promised to send the quote later.',
          evidence: `Alice: "${input.message.body}"`,
          suggestedScope: 'Prepare and send the updated quote.',
          // Deliberately emit a draftReply to prove the runner enforces draftReply: null for owner messages
          draftReply: 'Must be stripped for owner commitment'
        }
      }
    })
    h.service.setConfig({ conversationId: DIRECT_DM_ID, enabled: true })

    h.service.handleChatEvent({
      snapshot: h.getSnapshot(),
      touchedConversationIds: [DIRECT_DM_ID],
      pushedMessages: [
        makeIncomingMessage({
          conversationId: DIRECT_DM_ID,
          clientId: '0193a600-0001-7000-8000-000000001201',
          serverId: '0193a600-1001-7000-8000-000000001201',
          serverSeq: 6,
          senderId: ACCOUNT_A,
          body: ZH_OWNER_CASUAL
        })
      ]
    })
    await flushMicrotasks()
    h.service.handleChatEvent({
      snapshot: h.getSnapshot(),
      touchedConversationIds: [DIRECT_DM_ID],
      pushedMessages: [
        makeIncomingMessage({
          conversationId: DIRECT_DM_ID,
          clientId: '0193a600-0001-7000-8000-000000001202',
          serverId: '0193a600-1001-7000-8000-000000001202',
          serverSeq: 7,
          senderId: ACCOUNT_A,
          body: ZH_OWNER_PROMISE
        })
      ]
    })
    await flushMicrotasks()

    expect(h.evaluatorSpy).toHaveBeenCalledTimes(2)
    expect(h.evaluatorSpy.mock.calls[1]?.[0].triggerKind).toBe('owner_commitment')
    const snap = h.service.snapshot()
    if (snap.status !== 'ready') {
      throw new Error('Expected ready snapshot')
    }
    const suggestions = snap.conversations[DIRECT_DM_ID]!.suggestions
    expect(suggestions).toHaveLength(1)
    expect(suggestions[0]!.draftReply).toBeNull()

    // Parser also enforces draftReply: null for owner_commitment
    const parsed = parsePrivateCopilotDecision(
      JSON.stringify({
        action: 'suggest',
        title: 'Send contract',
        summary: 'Owner promised to send contract.',
        evidence: 'Owner: send contract',
        suggestedScope: 'Send contract tomorrow',
        draftReply: 'Should be stripped'
      }),
      'owner_commitment'
    )
    expect(parsed?.action === 'suggest' && parsed.draftReply).toBeNull()

    // Prompt encourages autonomous analysis with owner MEMORY.md and [Owner] tag
    const prompt = buildPrivateCopilotPrompt({
      accountId: ACCOUNT_A,
      conversationId: DIRECT_DM_ID,
      conversationKind: 'direct',
      conversationTitle: 'Gamma',
      triggerKind: 'owner_commitment',
      message: makeIncomingMessage({
        conversationId: DIRECT_DM_ID,
        senderId: ACCOUNT_A,
        body: ZH_OWNER_PROMISE
      }),
      senderName: 'Alice',
      recentMessages: [],
      memoryExcerpt: null,
      ownerMemoryExcerpt: 'Project Apollo launches Friday.',
      signal: new AbortController().signal
    })
    expect(prompt).toContain('[Owner]')
    expect(prompt).toContain('Analyze autonomously')
    expect(prompt).toContain('Project Apollo launches Friday.')
    expect(prompt).toContain('primary language')
  })

  it('isolates 1:1 DM delegated sessions, source links, and private tasks across accounts on the same Mac and fences inactive peers', async () => {
    const h = makeHarness({
      burstDebounceMs: 0,
      delegatePort: {
        delegate: async () => ({
          sessionId: 'dm-delegated-session-account-a',
          providerAgent: 'codex',
          providerModel: 'gpt-5.6-sol'
        }),
        cancelSession: async () => undefined
      }
    })
    h.service.setConfig({ conversationId: DIRECT_DM_ID, enabled: true })

    h.service.handleChatEvent({
      snapshot: h.getSnapshot(),
      touchedConversationIds: [DIRECT_DM_ID],
      pushedMessages: [
        makeIncomingMessage({
          conversationId: DIRECT_DM_ID,
          clientId: '0193a600-0001-7000-8000-000000001301',
          serverId: '0193a600-1001-7000-8000-000000001301',
          serverSeq: 6,
          senderId: PEER_C,
          body: 'Can you confirm our release timeline today?'
        })
      ]
    })
    await flushMicrotasks()

    const snapA = h.service.snapshot()
    if (snapA.status !== 'ready') {
      throw new Error('Expected Account A ready snapshot')
    }
    const suggA = snapA.conversations[DIRECT_DM_ID]!.suggestions[0]!
    expect(suggA.sourceLink).toContain(`knotport://people/direct/${DIRECT_DM_ID}/message/`)

    // Delegate the 1:1 DM suggestion under Account A
    const delegated = await h.service.delegatePrivateTask({
      expectedAccountId: ACCOUNT_A,
      conversationId: DIRECT_DM_ID,
      suggestionId: suggA.id,
      targetBotId: BOT_LOCAL_ID,
      scope: 'Draft private timeline check for Gamma'
    })
    expect(delegated.ok).toBe(true)
    if (!delegated.ok) {
      throw new Error('Expected delegation success')
    }
    expect(delegated.task.delegatedSessionId).toBe('dm-delegated-session-account-a')
    expect(delegated.task.sourceLink).toBe(suggA.sourceLink)
    expect(h.openPeopleStore(ACCOUNT_A, DIRECT_DM_ID).newestNumber()).toBe(1)
    expect(h.sharedItems.newestNumber()).toBe(0)

    // Switch to Account B on the same Mac -> zero DM suggestions, delegated sessions, tasks, or source links
    h.setAccount(ACCOUNT_B, makeChatSnapshot(ACCOUNT_B, [], true))
    const snapB = h.service.snapshot()
    if (snapB.status !== 'ready') {
      throw new Error('Expected Account B ready snapshot')
    }
    expect(snapB.conversations[DIRECT_DM_ID]?.suggestions ?? []).toEqual([])
    expect(snapB.conversations[DIRECT_DM_ID]?.tasks ?? []).toEqual([])
    expect(snapB.conversations[DIRECT_DM_ID]?.notifications ?? []).toEqual([])
    expect(h.openPeopleStore(ACCOUNT_B, DIRECT_DM_ID).newestNumber()).toBe(0)
    expect(h.sharedItems.newestNumber()).toBe(0)

    // Cross-account cancel using Account A's expectedAccountId while signed into Account B is rejected
    const crossCancel = await h.service.cancelPrivateTask({
      expectedAccountId: ACCOUNT_A,
      conversationId: DIRECT_DM_ID,
      taskId: delegated.task.id
    })
    expect(crossCancel.ok).toBe(false)

    // Pending burst is immediately fenced when peer becomes inactive
    const h2 = makeHarness({ burstDebounceMs: 35 })
    h2.service.setConfig({ conversationId: DIRECT_DM_ID, enabled: true })
    h2.service.handleChatEvent({
      snapshot: h2.getSnapshot(),
      touchedConversationIds: [DIRECT_DM_ID],
      pushedMessages: [
        makeIncomingMessage({
          conversationId: DIRECT_DM_ID,
          clientId: '0193a600-0001-7000-8000-000000001302',
          serverId: '0193a600-1001-7000-8000-000000001302',
          serverSeq: 6,
          senderId: PEER_C,
          body: ZH_REVIEW_PR
        })
      ]
    })
    const inactiveSnap = makeChatSnapshot(ACCOUNT_A, [], false)
    h2.setSnapshot(inactiveSnap)
    h2.service.handleChatEvent({ snapshot: inactiveSnap, touchedConversationIds: [DIRECT_DM_ID] })
    await new Promise((resolve) => setTimeout(resolve, 75))
    expect(h2.evaluatorSpy).not.toHaveBeenCalled()
  })
})
