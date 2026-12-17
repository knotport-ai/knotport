import { expect, it, vi } from 'vitest'
import type { CodexAppServerConnectionHandlers } from '../../codex/app-server/codex-app-server-connection-types'
import { openCodexEvaluator } from './codex-evaluator'

const fake = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock('../../codex/app-server/codex-app-server-connection', () => ({
  openCodexAppServerConnection: fake.open
}))
vi.mock('../../codex/structured/prompts/codex-structured-read-only', () => ({
  codexReadOnlyThreadConfig: (mode: string) => ({ mode }),
  codexReadOnlyMcpOff: async () => ({ disabled: true })
}))
it('uses one ephemeral reply-only thread and excludes unrelated deltas and late turns', async () => {
  const close = vi.fn(async () => true)
  const reject = vi.fn()
  let handlers: CodexAppServerConnectionHandlers = {}
  const request = vi.fn(
    async (method: string, _: unknown, options?: { onReply: (response: unknown) => void }) => {
      if (method === 'thread/start') {
        return { model: 'demo', thread: { id: 't' } }
      }
      options?.onReply({ turn: { id: 'current' } })
      const emit = handlers.onNotification!
      emit('item/agentMessage/delta', { threadId: 't', turnId: 'previous', delta: 'stale' })
      emit('item/agentMessage/delta', { threadId: 'other', turnId: 'current', delta: 'foreign' })
      emit('item/agentMessage/delta', { threadId: 't', turnId: 'current', delta: 'ok' })
      emit('item/completed', {
        threadId: 't',
        turnId: 'current',
        item: { type: 'agentMessage', text: 'final' }
      })
      emit('turn/completed', { threadId: 't', turn: { id: 'current', status: 'completed' } })
      return {}
    }
  )
  fake.open.mockImplementation(async (_, h) => {
    handlers = h
    return { request, close, respondWithError: reject }
  })
  const lifetime = new AbortController()
  const session = await openCodexEvaluator(
    'codex',
    '.',
    undefined,
    'demo',
    lifetime.signal,
    () => {}
  )
  expect(request).toHaveBeenCalledWith(
    'thread/start',
    expect.objectContaining({
      ephemeral: true,
      approvalPolicy: 'never',
      sandbox: 'read-only',
      config: { mode: 'reply-only', disabled: true }
    })
  )
  const show = vi.fn()
  for (const text of ['one', 'two']) {
    await expect(session.run(text, lifetime.signal, show)).resolves.toBe('final')
  }
  expect(show.mock.calls).toEqual([['ok'], ['ok']])
  expect(fake.open).toHaveBeenCalledOnce()
  handlers.onServerRequest?.({ id: 1, method: 'approval', params: {} })
  expect(reject).toHaveBeenCalledOnce()
  lifetime.abort()
  expect(close).toHaveBeenCalledOnce()
})
