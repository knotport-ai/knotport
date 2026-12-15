import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { OWNER_RECOVERY_METHODS } from '../../../shared/orchestration/orchestration-owner-recovery'
import { ORCHESTRATION_COMPATIBILITY_HOST_KIND_ENV } from '../../../shared/orchestration/orchestration-compatibility-evidence'
import { RuntimeClient } from '../../runtime/client'
import { resolveOrchestrationTerminalHandle } from './terminal-identity'

const id = '4a1f6c2e-8b3d-4e7a-9c15-0d2b6e8f1a37'
const caller = { live: true, knotportSessionId: `knotport_session_id:${id}` }
const client = new RuntimeClient(undefined, 1000, null, null)
function probe(result: unknown) {
  return vi
    .spyOn(client, 'call')
    .mockResolvedValue({ id: 'probe', ok: true, result, _meta: { runtimeId: 'test' } })
}
beforeEach(() => {
  vi.stubEnv('KNOTPORT_STRUCTURED_SESSION', '1')
  vi.stubEnv('KNOTPORT_AGENT_SESSION_ID', undefined)
  vi.stubEnv('KNOTPORT_TERMINAL_HANDLE', 'term_inherited')
  vi.stubEnv('KNOTPORT_AGENT_RPC_ENDPOINT', 'broker')
  vi.stubEnv('KNOTPORT_AGENT_CAPABILITY_TOKEN', 'fixture')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it.each(OWNER_RECOVERY_METHODS)(
  'delegates %s to the host without guessing a pane',
  async (method) => {
    const call = probe({ caller, ownerRecoveryMethods: OWNER_RECOVERY_METHODS })
    const field = method === 'orchestration.check' ? 'terminal' : 'from'
    await expect(
      resolveOrchestrationTerminalHandle(new Map(), '.', client, field, { method })
    ).resolves.toBeUndefined()
    expect(call).toHaveBeenCalledExactlyOnceWith('orchestration.callerShow', undefined, {
      timeoutMs: 5000
    })
  }
)
it('uses the injected id with no extra call or timer, and preserves explicit callers', async () => {
  vi.useFakeTimers()
  const call = probe(null)
  const options = { method: 'orchestration.send' } as const
  vi.stubEnv('KNOTPORT_AGENT_SESSION_ID', id)
  await expect(
    resolveOrchestrationTerminalHandle(new Map(), '.', client, 'from', options)
  ).resolves.toBeUndefined()
  vi.stubEnv('KNOTPORT_AGENT_SESSION_ID', undefined)
  await expect(
    resolveOrchestrationTerminalHandle(
      new Map([['from', 'term_named']]),
      '.',
      client,
      'from',
      options
    )
  ).resolves.toBe('term_named')
  expect(call).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})
it.each([
  { caller: null, terminal: true },
  { caller: { ...caller, live: false } },
  { caller: { live: true, knotportSessionId: 'bad' } },
  { caller },
  { caller, ownerRecoveryMethods: [] },
  { caller, ownerRecoveryMethods: 'orchestration.send' }
])('refuses an unverifiable or unsupported caller %#', async (result) => {
  probe(result)
  await expect(
    resolveOrchestrationTerminalHandle(new Map(), '.', client, 'from', {
      method: 'orchestration.send'
    })
  ).rejects.toMatchObject({
    code: 'no_active_sender_terminal',
    data: { effectsApplied: false, nextSteps: [expect.any(String)] }
  })
})
it('supports legacy start only and treats terminal as its target', async () => {
  probe({ caller })
  await expect(
    resolveOrchestrationTerminalHandle(
      new Map([['terminal', 'term_target']]),
      '.',
      client,
      'from',
      { method: 'orchestration.workerStart' }
    )
  ).resolves.toBeUndefined()
})
it.each([
  ['on', 'server'],
  ['on-client', 'peer'],
  ['type', 'worker_done'],
  ['type', 'heartbeat']
])('does not recover a routed or lifecycle send: %s %s', async (key, value) => {
  const call = probe({})
  await expect(
    resolveOrchestrationTerminalHandle(new Map([[key, value]]), '.', client, 'from', {
      method: 'orchestration.send'
    })
  ).rejects.toMatchObject({ code: 'no_active_sender_terminal' })
  expect(call).not.toHaveBeenCalled()
})
it.each([
  'KNOTPORT_AGENT_RPC_ENDPOINT',
  'KNOTPORT_AGENT_CAPABILITY_TOKEN',
  ORCHESTRATION_COMPATIBILITY_HOST_KIND_ENV
])('requires local broker credentials: %s', async (variable) => {
  vi.stubEnv(variable, variable === ORCHESTRATION_COMPATIBILITY_HOST_KIND_ENV ? 'ssh' : undefined)
  const call = probe({})
  await expect(
    resolveOrchestrationTerminalHandle(new Map(), '.', client, 'terminal', {
      method: 'orchestration.check'
    })
  ).rejects.toMatchObject({ data: { effectsApplied: false } })
  expect(call).not.toHaveBeenCalled()
})
it('does not leak the probe failure or read another mailbox', async () => {
  const call = probe({}).mockRejectedValue(new Error('private detail'))
  await expect(
    resolveOrchestrationTerminalHandle(new Map(), '.', client, 'terminal', {
      method: 'orchestration.check'
    })
  ).rejects.toThrow(/active owner chat/)
  expect(call).toHaveBeenCalledTimes(1)
})
