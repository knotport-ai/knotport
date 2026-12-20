import { beforeEach, expect, it, vi } from 'vitest'
import type { RpcContext } from '../core'
import {
  issueSessionCapabilityToken,
  revokeSessionToken
} from '../../../security/session-capability-token'
import { installAppleRoute, AppleWindowRelay, appleRoute } from '../../../apple-events/apple-route'
import { BotAppleOperation } from '../../../../shared/bots/apple-events'
import { BOT_APPLE_METHOD, appleCaller } from './bots-apple'
const state = vi.hoisted(() => ({
  owner: true,
  working: true,
  turn: 't',
  bot: { id: 'b', name: 'Ada', shares: Array<string>() }
}))
vi.mock('../../../bots/bot-session-tabs', () => ({ botOfSession: () => state.bot }))
vi.mock('../../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    agentRunning: () => true,
    reads: { agentReadPage: async () => ({ state: state.working ? 'working' : 'done' }) }
  })
}))
vi.mock('./orchestration/messaging/bot-turn-read', () => ({
  readBotTurn: async () => ({
    turn: { typedByOwner: state.owner, turnItemId: state.turn, rootItemId: 'root' }
  })
}))
function context() {
  const { payload } = issueSessionCapabilityToken({
    principalKind: 'bot',
    botId: 'b',
    sessionId: 'chat',
    actsFor: 'owner'
  })
  const runtime = {
    bots: { enabled: () => true, list: () => [state.bot] },
    lookAround: { botOfLook: () => null },
    getOrchestrationDb: () => ({})
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies only the runtime methods used for Apple admission.
  return {
    runtime,
    caller: { kind: 'agent-session', ...payload },
    agentPrincipal: payload,
    agentBrokerChannel: true
  } as unknown as RpcContext
}
beforeEach(() => {
  state.owner = true
  state.working = true
  state.turn = 't'
  state.bot.shares = []
})
const read = BotAppleOperation.parse({
  callerSessionId: 'chat',
  operation: { action: 'listCalendars' }
})
it('has no permission request method and refuses headless, unsigned, paired and cross-session callers', async () => {
  const ctx = context()
  await expect(appleCaller(ctx, 'chat')).rejects.toThrow()
  const run = vi.fn(async () => [])
  installAppleRoute(ctx.runtime, run)
  await expect(appleCaller({ ...ctx, caller: { kind: 'local-cli' } }, 'chat')).rejects.toThrow()
  await expect(appleCaller({ ...ctx, agentPrincipal: undefined }, 'chat')).rejects.toThrow()
  await expect(appleCaller({ ...ctx, pairedDeviceId: 'peer' }, 'chat')).rejects.toThrow()
  await expect(appleCaller(ctx, 'wrong')).rejects.toThrow()
  expect(
    BotAppleOperation.safeParse({ ...read, operation: { action: 'requestFullAccess' } }).success
  ).toBe(false)
  expect(run).not.toHaveBeenCalled()
})
it('rechecks the active owner turn, sharing and capability revocation', async () => {
  const ctx = context()
  installAppleRoute(ctx.runtime, async () => [])
  const grant = await appleCaller(ctx, 'chat')
  state.turn = 'next'
  await expect(grant.validate()).rejects.toThrow()
  state.owner = false
  await expect(appleCaller(ctx, 'chat')).rejects.toThrow()
  state.owner = true
  state.working = false
  await expect(appleCaller(ctx, 'chat')).rejects.toThrow()
  state.working = true
  state.bot.shares = ['peer']
  await expect(appleCaller(ctx, 'chat')).rejects.toThrow()
  state.bot.shares = []
  revokeSessionToken(ctx.agentPrincipal!.tokenId)
  await expect(appleCaller(ctx, 'chat')).rejects.toThrow()
})
it('delivers a scoped job to the attached desktop and retires it on lease loss', async () => {
  const ctx = context()
  const relay = new AppleWindowRelay()
  const emit = vi.fn()
  relay.attach(ctx.runtime, emit, () => {})
  const result = BOT_APPLE_METHOD.handler(read, ctx)
  await vi.waitFor(() => expect(emit).toHaveBeenCalledOnce())
  const event = emit.mock.calls[0]![0]
  expect(event.job).toMatchObject({
    botId: 'b',
    source: 'apple-calendar',
    operation: read.operation
  })
  await relay.answer({ id: event.id, check: true })
  const calendars = [{ id: 'c', title: 'Work', account: 'Local', writable: true }]
  await relay.answer({ id: event.id, value: calendars })
  await expect(result).resolves.toEqual(calendars)
  await expect(relay.answer({ id: event.id, value: [] })).rejects.toThrow()
  relay.close()
  expect(appleRoute(ctx.runtime)).toBeUndefined()
})
