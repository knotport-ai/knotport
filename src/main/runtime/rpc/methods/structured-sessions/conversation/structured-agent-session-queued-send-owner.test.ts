import type * as BotSessionTabs from '../../../../../bots/bot-session-tabs'
import type * as BotChatAccess from '../../../../gateway/gateway-bot-chat-access'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  clearStructuredHostStub,
  dispatcher,
  hostStub
} from '../protocol/structured-agent-session-rpc.test-fixture'
import {
  envelope,
  request,
  SESSION,
  STRUCTURED_CLIENT
} from '../protocol/structured-agent-session-rpc-client.test-fixture'

const access = vi.hoisted(() => ({ direct: true }))
vi.mock('../../../../../bots/bot-session-tabs', async (original) => ({
  ...(await original<typeof BotSessionTabs>()),
  botOfSession: () => ({ id: 'helper' })
}))
vi.mock('../../../../gateway/gateway-bot-chat-access', async (original) => ({
  ...(await original<typeof BotChatAccess>()),
  gatewayMayMessageBotChat: () => access.direct
}))

const queuedMessageSend = vi.fn(
  async (_caller: unknown, _params: { owner?: { botId: string; verify: () => boolean } }) => ({
    ok: true,
    value: {}
  })
)

beforeEach(() => {
  access.direct = true
  queuedMessageSend.mockClear()
  setStructuredAgentSessionHost(Object.assign(hostStub(), { queuedMessageSend }))
})
afterEach(clearStructuredHostStub)

const press = (caller: { kind: 'desktop' } | undefined, extra = {}) =>
  dispatcher({ bots: { enabled: () => true, list: () => [] } }).dispatch(
    request('agentSession.queuedMessageSend', {
      envelope: envelope(),
      messageId: 'queued-1',
      ...extra
    }),
    { ...STRUCTURED_CLIENT, ...(caller ? { caller } : {}) }
  )

async function send(caller?: { kind: 'desktop' }) {
  expect(await press(caller)).toMatchObject({ ok: true })
  return queuedMessageSend.mock.calls.at(-1)![1]
}

it('names the owner of a direct bot chat, and answers again from live access', async () => {
  const { owner } = await send({ kind: 'desktop' })
  expect(owner?.botId).toBe('helper')
  expect(owner?.verify()).toBe(true)
  access.direct = false
  expect(owner?.verify()).toBe(false)
})

it('names nobody for a shared or background chat', async () => {
  access.direct = false
  expect(await send({ kind: 'desktop' })).not.toHaveProperty('owner')
})

it('names nobody for a caller not proven to be the owner, and refuses one that claims it', async () => {
  expect(await send()).toEqual({
    envelope: expect.objectContaining({ sessionId: SESSION }),
    messageId: 'queued-1'
  })
  queuedMessageSend.mockClear()
  expect(await press(undefined, { owner: { botId: 'helper' } })).toMatchObject({ ok: false })
  expect(queuedMessageSend).not.toHaveBeenCalled()
})
