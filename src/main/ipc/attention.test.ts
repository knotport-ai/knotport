import type { IpcMainInvokeEvent } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import { AccountIdSchema } from '../../shared/conversations/people'
import { ConversationIdSchema } from '../../shared/conversations/chat-view'
import { TASK_NOTICE_OPEN } from '../../shared/bots/shared-task-approval'
import { CONVERSATION_NOTICE_OPEN } from '../../shared/notifications/notification-settings-types'
import type { AttentionTarget } from '../attention/attention-alert'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { registerAttentionHandlers } from './attention'

const { handlers, trusted } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, argument?: unknown) => unknown>(),
  trusted: { value: true }
}))
vi.mock('electron', () => ({
  ipcMain: {
    removeHandler: (channel: string) => handlers.delete(channel),
    handle: (channel: string, handler: (event: unknown, argument?: unknown) => unknown) =>
      handlers.set(channel, handler)
  }
}))
vi.mock('./ui', () => ({ isTrustedUIRendererMainFrame: () => trusted.value }))

const PANE = 'tab-1:3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const targets = new Map<string, AttentionTarget>()
const attention = {
  view: vi.fn(async () => 'view'),
  card: vi.fn(async () => null),
  deliverNow: vi.fn(async () => undefined),
  forget: vi.fn(async () => undefined),
  close: vi.fn(async () => undefined),
  find: (id: string) => {
    const target = targets.get(id)
    return target && { id, target }
  }
}
const send = vi.fn()
const call = (channel: string, argument?: unknown): unknown =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a handler reads only its sender here.
  handlers.get(channel)!({ sender: { send } } as unknown as IpcMainInvokeEvent, argument)

beforeEach(() => {
  vi.clearAllMocks()
  targets.clear()
  trusted.value = true
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers reach only these calls of the attention host.
  registerAttentionHandlers({ attention } as unknown as Pick<KnotportRuntimeService, 'attention'>)
})

it('answers nobody but the app’s own window', () => {
  trusted.value = false
  expect([...handlers.keys()].toSorted()).toEqual([
    'attention:card',
    'attention:closeCard',
    'attention:deliverNow',
    'attention:forget',
    'attention:open',
    'attention:view'
  ])
  for (const channel of handlers.keys()) {
    expect(() => call(channel)).toThrow('Only the app window')
  }
  for (const answer of [attention.view, attention.card, attention.deliverNow, attention.forget]) {
    expect(answer).not.toHaveBeenCalled()
  }
})

it('closes only cards named by number', async () => {
  await call('attention:closeCard', [1, '2', null, 3])
  expect(attention.close).toHaveBeenCalledWith([1, 3])
  await call('attention:closeCard', 'all')
  expect(attention.close).toHaveBeenLastCalledWith([])
})

it('opens what an alert is about, as its banner would have', async () => {
  const task = { uid: 'uid-1', botId: 'bot-a', questionId: 'e1' }
  const conversation = {
    accountId: AccountIdSchema.parse('account'),
    conversationId: ConversationIdSchema.parse('3f2504e0-4f89-41d3-9a0c-0305e82c3302')
  }
  targets.set('task', { task, worktreeId: 'folder:bot', paneKey: PANE })
  targets.set('chat', { conversation })
  targets.set('pane', { worktreeId: 'repo::/work/api', paneKey: PANE })
  targets.set('session', { worktreeId: 'folder:bot', paneKey: PANE, chat: true })
  targets.set('nowhere', {})
  const opened = (id: unknown): unknown[] => {
    send.mockClear()
    call('attention:open', id)
    return send.mock.calls
  }
  expect(opened('task')).toEqual([[TASK_NOTICE_OPEN, task]])
  expect(opened('chat')).toEqual([[CONVERSATION_NOTICE_OPEN, conversation]])
  expect(opened('pane')).toEqual([
    ['ui:activateWorktree', { repoId: 'repo', worktreeId: 'repo::/work/api' }],
    ['ui:focusTerminal', expect.objectContaining({ tabId: 'tab-1', worktreeId: 'repo::/work/api' })]
  ])
  expect(opened('session')).toEqual([
    [
      'ui:focusEditorTab',
      { tabId: 'tab-1', worktreeId: 'folder:bot', paneKey: PANE, userInitiated: true }
    ]
  ])
  for (const id of ['nowhere', 'gone', 7]) {
    expect(opened(id)).toEqual([])
  }
})
