import type * as botSessionTabs from '../../../../bots/bot-session-tabs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { OWNER_RECOVERY_METHODS } from '../../../../../shared/orchestration/orchestration-owner-recovery'
import {
  issueSessionCapabilityToken,
  revokeSessionToken
} from '../../../../security/session-capability-token'
import {
  createSessionCallerHarness,
  orchestrationRequest,
  SESSION_X,
  ADDRESS_X,
  ADDRESS_Y,
  type SessionCallerHarness
} from './session.test-fixture'
import {
  needsOrchestrationCallerResolution,
  resolveOrchestrationSessionCaller
} from './orchestration-session-caller'

const hostRef = vi.hoisted((): { current: unknown } => ({ current: null }))
const readTurn = vi.hoisted(() => vi.fn())
vi.mock(
  '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry',
  () => ({
    getStructuredAgentSessionHost: () => hostRef.current,
    onStructuredAgentSessionHostChanged: () => () => {}
  })
)
vi.mock('../../../../bots/bot-session-tabs', async (importOriginal) => ({
  ...(await importOriginal<typeof botSessionTabs>()),
  botOfSession: () => ({ id: 'builder' })
}))
vi.mock('../../methods/orchestration/messaging/bot-turn-read', () => ({ readBotTurn: readTurn }))

const owner = { turn: { typedByOwner: true, askers: [] }, actsFor: [{ kind: 'owner' }] }
let h: SessionCallerHarness
let issued: ReturnType<typeof issueSessionCapabilityToken>
beforeEach(() => {
  h = createSessionCallerHarness(hostRef)
  const record = h.records.get(SESSION_X)!
  h.records.set(SESSION_X, { ...record, lastTurn: { state: 'open', at: 1 } })
  issued = issueSessionCapabilityToken({
    principalKind: 'bot',
    botId: 'builder',
    sessionId: SESSION_X,
    actsFor: 'owner'
  })
  readTurn.mockResolvedValue(owner)
})
afterEach(() => {
  revokeSessionToken(issued.payload.tokenId)
  h.close()
  vi.restoreAllMocks()
  readTurn.mockReset()
})
function resolve(method: string, params: Record<string, unknown> = {}, pairedDeviceId?: string) {
  const request = { ...orchestrationRequest(method, params), agentCapabilityToken: issued.token }
  const route = { agentPrincipal: issued.payload, agentBrokerChannel: true, pairedDeviceId }
  const field =
    method === 'orchestration.check'
      ? 'terminal'
      : method.startsWith('orchestration.task')
        ? 'callerTerminalHandle'
        : 'from'
  expect(needsOrchestrationCallerResolution(request, field, route)).toBe(true)
  return resolveOrchestrationSessionCaller(h.runtime, request, route, field)
}
it.each(OWNER_RECOVERY_METHODS)('binds the verified signed owner for %s', async (method) => {
  const result = await resolve(method)
  expect(result.caller).toMatchObject({ sessionId: SESSION_X })
  expect(result.request.orchestrationCompatibilityEvidence).toEqual({ agentSessionId: SESSION_X })
  expect(Object.values(result.request.params ?? {})).toContain(ADDRESS_X)
  expect(readTurn).toHaveBeenCalledOnce()
})
it.each([
  { on: 'server' },
  { onClient: 'client' },
  { senderPaneKey: 'other' },
  { type: 'heartbeat' },
  { type: 'worker_done' },
  { from: ADDRESS_Y }
])('rejects a different route, worker lifecycle or caller %#', async (params) => {
  await expect(resolve('orchestration.send', params)).rejects.toMatchObject({
    data: { effectsApplied: false }
  })
})
it('cannot consume a different mailbox or act across hosts', async () => {
  await expect(resolve('orchestration.check', { terminal: ADDRESS_Y })).rejects.toMatchObject({
    code: 'consumer_fenced'
  })
  await expect(resolve('orchestration.check', { terminalPaneKey: 'other' })).rejects.toMatchObject({
    code: 'consumer_fenced'
  })
  await expect(resolve('orchestration.check', {}, 'remote')).rejects.toMatchObject({
    data: { effectsApplied: false }
  })
})
it('does not recover a restricted principal, an unverified channel or an unrelated method', () => {
  const request = orchestrationRequest('orchestration.reply', {})
  expect(
    needsOrchestrationCallerResolution(request, 'from', {
      agentPrincipal: { ...issued.payload, sessionToolsOnly: true },
      agentBrokerChannel: true
    })
  ).toBe(false)
  expect(
    needsOrchestrationCallerResolution(request, 'from', { agentPrincipal: issued.payload })
  ).toBe(false)
  expect(
    needsOrchestrationCallerResolution(
      { ...request, method: 'orchestration.workerStop' },
      undefined,
      { agentPrincipal: issued.payload, agentBrokerChannel: true }
    )
  ).toBe(false)
})
it('rechecks the turn and capability after a successful probe', async () => {
  await resolve('orchestration.callerShow')
  readTurn.mockImplementationOnce(async () => {
    h.records.set(SESSION_X, { ...h.records.get(SESSION_X)!, lastTurn: { state: 'open', at: 2 } })
    return owner
  })
  await expect(resolve('orchestration.reply')).rejects.toMatchObject({ code: 'permission_denied' })
  readTurn.mockImplementationOnce(async () => {
    revokeSessionToken(issued.payload.tokenId)
    return owner
  })
  await expect(resolve('orchestration.reply')).rejects.toMatchObject({ code: 'permission_denied' })
})
it('refuses tainted and non-owner turns', async () => {
  readTurn.mockResolvedValueOnce({ ...owner, actsFor: [{ kind: 'bot' }] })
  await expect(resolve('orchestration.check')).rejects.toMatchObject({ code: 'permission_denied' })
  issued.payload = { ...issued.payload, tainted: true }
  await expect(resolve('orchestration.check')).rejects.toMatchObject({ code: 'permission_denied' })
})

it('advertises recovery methods for an admitted owner and revalidates the actual Run lookup', async () => {
  const route = { agentPrincipal: issued.payload, agentBrokerChannel: true }
  const dispatch = (method: string) =>
    h.dispatcher.dispatch(
      { ...orchestrationRequest(method, {}), agentCapabilityToken: issued.token },
      route
    )
  expect(await dispatch('orchestration.callerShow')).toMatchObject({
    ok: true,
    result: {
      caller: { live: true, knotportSessionId: ADDRESS_X },
      ownerRecoveryMethods: OWNER_RECOVERY_METHODS
    }
  })
  expect(await dispatch('orchestration.runCurrent')).toMatchObject({
    ok: true,
    result: { run: null }
  })
  revokeSessionToken(issued.payload.tokenId)
  expect(await dispatch('orchestration.runCurrent')).toMatchObject({
    ok: false,
    error: { code: 'permission_denied', data: { effectsApplied: false } }
  })
})
