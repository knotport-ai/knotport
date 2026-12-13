import { expect, it, vi } from 'vitest'

type Callbacks = { onResponse: (response: { ok: boolean; result?: unknown }) => void }
type PendingSubscription = {
  callbacks: Callbacks
  resolve: (subscription: { unsubscribe: () => void }) => void
}

const subscriptions: PendingSubscription[] = []

vi.mock('../../runtime/client/web-runtime-calls', () => ({ callRuntimeResult: vi.fn() }))
vi.mock('../../runtime/client/web-runtime-session', () => ({
  requireActiveEnvironmentOrNull: () => ({ id: 'local' }),
  getClientForEnvironment: () => ({
    subscribe: (_method: string, _params: unknown, callbacks: Callbacks) =>
      new Promise((resolve) => subscriptions.push({ callbacks, resolve }))
  })
}))

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

// Removing the last listener while the stream starts, then adding one, must still end connected.
it('restarts the stream for a listener added while a stopped start settles', async () => {
  const { onDesktopIpc } = await import('./desktop-host-ipc')
  const removeFirst = onDesktopIpc('people:changed', () => undefined)
  await flush()
  expect(subscriptions).toHaveLength(1)

  removeFirst()
  const replacement = vi.fn()
  onDesktopIpc('people:changed', replacement)
  const staleUnsubscribe = vi.fn()
  subscriptions[0]!.resolve({ unsubscribe: staleUnsubscribe })
  await flush()

  expect(staleUnsubscribe).toHaveBeenCalledOnce()
  expect(subscriptions).toHaveLength(2)
  subscriptions[1]!.resolve({ unsubscribe: vi.fn() })
  await flush()
  subscriptions[1]!.callbacks.onResponse({
    ok: true,
    result: { type: 'event', channel: 'people:changed', args: [{ status: 'ready' }] }
  })
  expect(replacement).toHaveBeenCalledWith(expect.anything(), { status: 'ready' })
})
