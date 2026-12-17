import { beforeEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { ConversationIdSchema } from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import {
  canDelegateTask,
  delegatePrivateConversationTask,
  delegateReviewedTask
} from './reviewed-task'

const add = vi.hoisted(() => vi.fn())
vi.mock('@/lib/bot-hosts', () => ({ callBotRpc: add }))
beforeEach(() => {
  add.mockReset()
})

const task = {
  ownerSessionId: 'owner-session',
  intentId: 'example',
  reviewedScopeVersion: 1,
  target: makeTestBot(),
  scope: '  Prepare a short summary  ',
  activeModel: null
}

it.each([null, 'Gemini 4 Neon'])(
  'routes reviewed work through a new task chat with model hint %s',
  async (activeModel) => {
    const item = { chat: { id: 'child' } }
    add.mockResolvedValueOnce({ item })
    const request = { ...task, activeModel, groupId: 'private-source', transcript: 'raw input' }
    expect(await delegateReviewedTask(request)).toEqual({ item })
    expect(add).toHaveBeenCalledExactlyOnceWith(task.target, 'bots.items.add', {
      callerSessionId: task.ownerSessionId,
      forBot: task.target.id,
      chat: 'new',
      listeningModel: activeModel,
      listeningReview: { intentId: task.intentId, reviewedScopeVersion: 1 },
      status: 'working',
      title: 'Prepare a short summary',
      description: expect.stringMatching(
        /Do not send anything externally\.\nPrepare a short summary$/
      ),
      doneMeans: expect.stringContaining('Keep execution steps in this thread')
    })
    expect(JSON.stringify(add.mock.calls)).not.toMatch(/private-source|raw input/)
  }
)

it('rechecks paused targets and refuses empty or unbound requests', async () => {
  const target = makeTestBot({ paused: true })
  expect(canDelegateTask(target)).toBe(false)
  for (const change of [{ target }, { ownerSessionId: '' }, { scope: '   ' }]) {
    await expect(delegateReviewedTask({ ...task, ...change })).rejects.toThrow()
  }
  expect(add).not.toHaveBeenCalled()
})

it('delegates Group/People Private Copilot tasks through the account-isolated desktop IPC', async () => {
  const delegateIpc = vi.fn().mockResolvedValueOnce({
    ok: true,
    task: {
      id: 'task-1',
      delegatedSessionId: 'sub-99'
    }
  })
  const prevApi = globalThis.window?.api
  Object.defineProperty(globalThis, 'window', {
    value: {
      ...globalThis.window,
      api: {
        ...prevApi,
        chat: { privateCopilotDelegateTask: delegateIpc }
      }
    },
    configurable: true
  })

  const accountId = AccountIdSchema.parse('acct-owner-a')
  const conversationId = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
  const result = await delegatePrivateConversationTask({
    accountId,
    conversationId,
    suggestionId: 'sugg-1',
    target: task.target,
    scope: '  Check Q3 numbers privately  ',
    activeModel: 'Gemini 4 Neon'
  })

  expect(result.task.id).toBe('task-1')
  expect(delegateIpc).toHaveBeenCalledExactlyOnceWith({
    expectedAccountId: accountId,
    conversationId,
    suggestionId: 'sugg-1',
    targetBotId: task.target.id,
    scope: 'Check Q3 numbers privately',
    activeModel: 'Gemini 4 Neon'
  })
  expect(add).not.toHaveBeenCalled()
})
