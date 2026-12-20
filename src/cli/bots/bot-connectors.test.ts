import { afterEach, expect, it, vi } from 'vitest'
import { RuntimeClient } from '../runtime/client'
import { BOT_CONNECTORS_HANDLERS } from './bot-connectors'
import { BotConnectorOffer } from '../../shared/rpc-contract/bots-look-around-params'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it('keeps the legacy request and opts into grouped continuation fields explicitly', async () => {
  vi.stubEnv('KNOTPORT_AGENT_SESSION_ID', 'chat')
  const client = new RuntimeClient('fixture')
  const call = vi.spyOn(client, 'call').mockResolvedValue({
    id: 'request',
    ok: true,
    _meta: { runtimeId: 'test' },
    result: { message: 'Shown', offered: true }
  })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const run = (flags: Record<string, string>) =>
    BOT_CONNECTORS_HANDLERS['bot connectors']!({
      client,
      cwd: process.cwd(),
      json: false,
      flags: new Map(Object.entries(flags))
    })
  await run({ offer: 'slack' })
  expect(call).toHaveBeenCalledWith('bots.connector.offer', {
    callerSessionId: 'chat',
    source: 'slack'
  })
  await run({
    offer: 'mcp',
    'server-id': 'one',
    'continuation-label': 'Plan',
    'continuation-prompt': 'Plan the launch',
    'required-connectors': 'mcp, linear'
  })
  expect(BotConnectorOffer.parse(call.mock.calls[1]?.[1])).toEqual({
    callerSessionId: 'chat',
    source: 'mcp',
    serverId: 'one',
    continuation: {
      continuationLabel: 'Plan',
      continuationPrompt: 'Plan the launch',
      requiredConnectorIds: ['mcp', 'linear']
    }
  })
  await expect(run({ offer: 'google', 'continuation-label': 'Plan' })).rejects.toThrow(
    'Provide both'
  )
  expect(call).toHaveBeenCalledTimes(2)
})

it('sends only validated Apple operations and never requests permission from the CLI', async () => {
  vi.stubEnv('KNOTPORT_AGENT_SESSION_ID', 'chat')
  const client = new RuntimeClient('fixture')
  const call = vi
    .spyOn(client, 'call')
    .mockResolvedValue({ id: 'req', ok: true, _meta: { runtimeId: 'test' }, result: [] })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const run = (apple: string, input: object) =>
    BOT_CONNECTORS_HANDLERS['bot connectors']!({
      client,
      cwd: process.cwd(),
      json: true,
      flags: new Map([
        ['apple', apple],
        ['input', JSON.stringify(input)]
      ])
    })
  await expect(run('requestFullAccess', {})).rejects.toThrow()
  await expect(run('listEvents', { calendarId: 'one' })).rejects.toThrow()
  expect(call).not.toHaveBeenCalled()
  await run('listReminders', { calendarId: 'one', completed: false })
  expect(call).toHaveBeenCalledWith('bots.apple.perform', {
    callerSessionId: 'chat',
    operation: { action: 'listReminders', calendarId: 'one', completed: false, limit: 50 }
  })
})
