import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RuntimeClient } from '../../runtime/client'
import { resolveWorkerListRunScope } from './worker-list-run-scope'

const client = new RuntimeClient(undefined, 1000, null, null)
const success = (result: unknown) => ({
  ok: true as const,
  id: 'current',
  result,
  _meta: { runtimeId: 'test' }
})
beforeEach(() => {
  vi.stubEnv('KNOTPORT_STRUCTURED_SESSION', '1')
  vi.stubEnv('KNOTPORT_AGENT_SESSION_ID', undefined)
  vi.stubEnv('KNOTPORT_AGENT_RPC_ENDPOINT', 'broker')
  vi.stubEnv('KNOTPORT_AGENT_CAPABILITY_TOKEN', 'fixture')
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})
it('does not resolve a caller for an explicit Run', async () => {
  const call = vi.spyOn(client, 'call')
  expect(await resolveWorkerListRunScope(new Map([['run', 'chosen']]), '.', client)).toEqual({
    run: 'chosen',
    source: 'flag'
  })
  expect(call).not.toHaveBeenCalled()
})
it('only widens a recovered scope when the host positively reports no binding', async () => {
  const caller = {
    live: true,
    knotportSessionId: 'knotport_session_id:4a1f6c2e-8b3d-4e7a-9c15-0d2b6e8f1a37'
  }
  const call = vi
    .spyOn(client, 'call')
    .mockResolvedValueOnce(success({ caller, ownerRecoveryMethods: ['orchestration.runCurrent'] }))
    .mockResolvedValueOnce(success({ run: null }))
  expect(await resolveWorkerListRunScope(new Map(), '.', client)).toEqual({ source: 'all' })
  expect(call).toHaveBeenLastCalledWith('orchestration.runCurrent', { from: undefined })
})
it('never widens an unverified chat to all Runs', async () => {
  const call = vi.spyOn(client, 'call').mockRejectedValue(new Error('unavailable'))
  await expect(resolveWorkerListRunScope(new Map(), '.', client)).rejects.toMatchObject({
    code: 'no_active_sender_terminal'
  })
  vi.stubEnv('KNOTPORT_AGENT_SESSION_ID', 'session')
  await expect(resolveWorkerListRunScope(new Map(), '.', client)).rejects.toThrow('unavailable')
  call.mockResolvedValueOnce(success({ run: {} }))
  await expect(resolveWorkerListRunScope(new Map(), '.', client)).rejects.toThrow('confirm')
  call.mockResolvedValueOnce(success({ run: { id: 'current' } }))
  expect(await resolveWorkerListRunScope(new Map(), '.', client)).toEqual({
    source: 'bound',
    run: 'current'
  })
})
