// @vitest-environment happy-dom
import { toast } from 'sonner'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentSessionQueuedMessage } from '../../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import { useStructuredAgentSessionQueuedMessages } from './use-structured-agent-session-queued-messages'

afterEach(cleanup)

let capability = 'supported'
vi.mock(
  '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability',
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useStructuredAgentSessionHostCapabilityState: () => capability
  })
)

const messages: AgentSessionQueuedMessage[] = Array.from({ length: 51 }, (_, position) => ({
  messageId: `queued-${position}`,
  position,
  state: 'waiting',
  body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Queued note' }] },
  ...(position === 0 ? { batchRevision: 'host-snapshot' } : {})
}))

type Args = Parameters<typeof useStructuredAgentSessionQueuedMessages>[0]
const mutate: Args['mutate'] = async () => null
const dropped: Args['editTransport']['write'] = async () => ({ kind: 'dropped' })

it('sends one full ordered snapshot, preserves cards on a lost reply and retries with the same ID', async () => {
  const first = Promise.withResolvers<void>()
  const sent: { batch: unknown; operationId: string | undefined }[] = []
  const write: Args['editTransport']['write'] = async (
    method,
    fingerprintMethod,
    fields,
    operationId
  ) => {
    expect(method).toBe('agentSession.queuedMessagesSendAll')
    expect(fingerprintMethod).toBe(method)
    sent.push({ batch: fields.batch, operationId })
    await first.promise
    return {
      kind: 'not-done',
      notice: 'Could not confirm the send',
      failure: { kind: 'unconfirmed' }
    }
  }
  const args: Args = {
    enabled: true,
    batchCurrent: true,
    queuedMessages: messages,
    queuePause: { reason: 'stopped' },
    submissions: [],
    hasPendingPrompt: false,
    isWorking: false,
    steerInterrupts: false,
    stopping: false,
    transcriptShown: false,
    composerScopeKey: undefined,
    editTransport: {
      target: { kind: 'local' },
      sessionId: 'session',
      capable: false,
      write: dropped
    },
    admit: () => ({ target: { kind: 'local' }, write, mutate }),
    capturePresentation: () => () => false,
    mutate
  }
  const view = renderHook(useStructuredAgentSessionQueuedMessages, { initialProps: args })
  for (const count of [0, 1]) {
    view.rerender({ ...args, queuedMessages: messages.slice(0, count) })
    expect(view.result.current.sendAll).toBeUndefined()
  }
  capability = 'unsupported'
  view.rerender(args)
  expect(view.result.current.sendAll).toBeUndefined()
  capability = 'supported'
  view.rerender(args)
  const cards = view.result.current.cards
  view.rerender({
    ...args,
    queuedMessages: [{ ...messages[0]!, batchBlock: 'editing' }, ...messages.slice(1)]
  })
  expect(view.result.current.cards).toBe(cards)
  expect(view.result.current.sendAll?.block).toBe('editing')
  view.rerender({ ...args, hasPendingPrompt: true })
  expect(view.result.current.sendAll?.block).toBe('prompt')
  view.rerender({ ...args, isWorking: true })
  expect(view.result.current.sendAll?.block).toBe('working')
  view.rerender(args)
  const send = view.result.current.sendAll!.send
  await act(async () => {
    void send()
    expect(await send()).toBe(false)
  })
  expect(view.result.current.queuePending).toBe('sendAll')
  expect(sent).toEqual([
    {
      batch: { revision: 'host-snapshot', messageIds: messages.map(({ messageId }) => messageId) },
      operationId: expect.any(String)
    }
  ])
  await act(async () => first.resolve())
  expect(view.result.current.queuePending).toBeNull()
  expect(view.result.current.cards).toHaveLength(51)
  await act(async () => {
    expect(await view.result.current.sendAll!.send()).toBe(false)
  })
  expect(sent[1]).toEqual(sent[0])
})

it('explains a retained card after Steer and releases the action for the next click', async () => {
  const info = vi.spyOn(toast, 'info').mockReturnValue('notice')
  const host = { mutate }
  const execute = vi
    .spyOn(host, 'mutate')
    .mockResolvedValueOnce({
      clientMessageId: 'operation',
      queued: { messageId: 'queued-0', position: 1, state: 'waiting' }
    })
    .mockResolvedValueOnce({ clientMessageId: 'next', submission: { dispatchState: 'pending' } })
  const args: Args = {
    enabled: true,
    queuedMessages: messages.slice(0, 1),
    queuePause: null,
    submissions: [],
    hasPendingPrompt: false,
    isWorking: true,
    steerInterrupts: false,
    stopping: false,
    transcriptShown: true,
    composerScopeKey: undefined,
    editTransport: {
      target: { kind: 'local' },
      sessionId: 'session',
      capable: false,
      write: dropped
    },
    admit: () => ({ target: { kind: 'local' }, write: dropped, mutate: host.mutate }),
    capturePresentation: () => () => true,
    mutate: host.mutate
  }
  const view = renderHook(useStructuredAgentSessionQueuedMessages, { initialProps: args })
  try {
    await act(async () => {
      await view.result.current.steer('queued-0')
    })
    expect(info).toHaveBeenCalledWith(expect.stringContaining('still queued'), {
      position: 'top-center',
      id: 'queued-steer-queued-0'
    })
    await act(async () => {
      await view.result.current.steer('queued-0')
    })
    expect(execute).toHaveBeenCalledTimes(2)
    expect(info).toHaveBeenCalledTimes(1)
  } finally {
    execute.mockRestore()
    info.mockRestore()
  }
})

it('answers the shortcut only for a head the turn takes now, and never calls a waiting press sent', async () => {
  const info = vi.spyOn(toast, 'info').mockReturnValue('notice')
  const sent = vi.fn()
  const queued: Args['mutate'] = async (_method, _fingerprint, fields) => {
    sent(fields)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this test sends one method, and this is that method's reply.
    return {
      clientMessageId: 'operation',
      queued: { messageId: 'queued-0', position: 1, state: 'waiting' }
    } as never
  }
  const head = messages[0]!
  const args: Args = {
    enabled: true,
    queuedMessages: [head],
    queuePause: null,
    submissions: [],
    hasPendingPrompt: false,
    isWorking: true,
    steerInterrupts: false,
    stopping: false,
    transcriptShown: true,
    composerScopeKey: undefined,
    editTransport: {
      target: { kind: 'local' },
      sessionId: 'session',
      capable: false,
      write: dropped
    },
    admit: () => ({ target: { kind: 'local' }, write: dropped, mutate: queued }),
    capturePresentation: () => () => true,
    mutate: queued
  }
  const view = renderHook(useStructuredAgentSessionQueuedMessages, { initialProps: args })
  try {
    await act(async () => {
      expect(view.result.current.steerHead?.()).toBe(true)
      // The same frame's second press is the first one's.
      await view.result.current.steer('queued-0')
    })
    expect(sent).toHaveBeenCalledExactlyOnceWith({ messageId: 'queued-0' })
    expect(info).toHaveBeenLastCalledWith(
      expect.stringContaining('still queued'),
      expect.anything()
    )

    for (const wait of [
      { waitReason: 'prompt' },
      { waitReason: 'starting', sendWhenReady: true }
    ] as const) {
      view.rerender({ ...args, queuedMessages: [{ ...head, waitsForAgent: true, ...wait }] })
      expect(view.result.current.steerHead).toBeUndefined()
    }
    await act(async () => view.result.current.steer('queued-0'))
    expect(info).toHaveBeenLastCalledWith(
      'Not sent yet. It sends as soon as the agent can take it.',
      expect.anything()
    )
  } finally {
    info.mockRestore()
  }
})
