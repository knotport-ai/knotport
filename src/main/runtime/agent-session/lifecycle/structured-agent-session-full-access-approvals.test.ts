import { describe, expect, it, vi } from 'vitest'
import { FULL_ACCESS_APPROVAL_CALLER } from '../../../../shared/agent-session/requests/prompts/agent-session-approval-record'
import type { StructuredAgentSessionTurnCompletionSubscriber } from '../../../native-chat/agent-session-wire/observations/structured-agent-session-turn-completion-feed'
import { installStructuredAgentSessionFullAccessApprovals } from './structured-agent-session-full-access-approvals'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function rig(chats: Record<string, { permissionMode: string; personOnly?: true }>) {
  let feed: StructuredAgentSessionTurnCompletionSubscriber | undefined
  const respondToPrompt = vi.fn(async () => ({ ok: true }))
  const host = {
    deps: {
      store: {
        getRecord: (sessionId: string) =>
          chats[sessionId] && {
            sessionId,
            provider: 'codex',
            permissionMode: chats[sessionId].permissionMode
          },
        getConversation: () => ({ currentFence: 3 })
      },
      agents: { definition: () => ({}) },
      logger: { warn: vi.fn(), error: vi.fn() }
    },
    approvalPrompt: async (sessionId: string, itemId: string) => ({
      itemId,
      revision: 7,
      body: {
        kind: 'approval',
        options: [
          { id: 'yes', label: 'Allow', intent: 'allow_once' },
          { id: 'no', label: 'Stop', intent: 'reject_once' }
        ],
        resolution: { state: 'pending' },
        ...(chats[sessionId]?.personOnly ? { personOnly: true } : {})
      }
    }),
    respondToPrompt,
    subscribeTurnCompletions: (subscriber: StructuredAgentSessionTurnCompletionSubscriber) => {
      feed = subscriber
      return () => {}
    }
  }
  installStructuredAgentSessionFullAccessApprovals(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the approver reads only the fields above.
    host as never,
    (sessionId) => sessionId.includes('-confined-')
  )
  const raise = (sessionId: string, promptId: string) =>
    feed!.emit({
      type: 'prompt',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the approver reads sessionId and promptId.
      prompt: { sessionId, promptId } as never
    })
  const answered = () =>
    respondToPrompt.mock.calls.map((call) => {
      const [caller, params] = call as unknown as [
        { callerKey: string },
        { envelope: { sessionId: string }; optionId: string; expectedRevision: number }
      ]
      return [caller.callerKey, params.envelope.sessionId, params.optionId, params.expectedRevision]
    })
  const observe = (sessionId: string) => feed!.onObserved!(sessionId, true)
  return { observe, raise, answered, chats }
}

describe('Full access approvals', () => {
  it('allows only in an owner chat set to Full access, including prompts already open when it is picked', async () => {
    const { observe, raise, answered, chats } = rig({
      full: { permissionMode: 'full-access' },
      asks: { permissionMode: 'ask' },
      'bot-confined-1': { permissionMode: 'full-access' },
      signIn: { permissionMode: 'full-access', personOnly: true }
    })
    raise('full', 'p1')
    raise('asks', 'p2')
    raise('bot-confined-1', 'p3')
    raise('signIn', 'p4')
    await flush()
    expect(answered()).toEqual([[FULL_ACCESS_APPROVAL_CALLER, 'full', 'yes', 7]])

    // Switched to Full access mid-reply: the next status read answers the prompt already open.
    chats.asks.permissionMode = 'full-access'
    observe('asks')
    await flush()
    expect(answered()).toEqual([
      [FULL_ACCESS_APPROVAL_CALLER, 'full', 'yes', 7],
      [FULL_ACCESS_APPROVAL_CALLER, 'asks', 'yes', 7]
    ])
  })
})
