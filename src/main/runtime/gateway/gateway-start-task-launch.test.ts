import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GATEWAY_SCHEMA_VERSION, GatewayCommandSchema } from '../../../shared/gateway/gateway-v1'
import { makeTestBot } from '../../bots/bot.test-fixture'
import type * as BotChatSessionModule from '../../bots/bot-chat-session'
import type { Bot } from '../../../shared/bot-types'
import type { KnotportRuntimeService } from '../knotport-runtime'
import { createGatewayCommandEffect } from './gateway-command-runtime'

const mocks = vi.hoisted(() => ({
  startBotSession: vi.fn<(...args: unknown[]) => Promise<string>>(async () => 'session-op-1')
}))

vi.mock('../../bots/bot-chat-session', async (importOriginal) => {
  const original = await importOriginal<typeof BotChatSessionModule>()
  return {
    ...original,
    startBotSession: mocks.startBotSession
  }
})

const ENVELOPE = {
  schemaVersion: GATEWAY_SCHEMA_VERSION,
  clientOperationKey: 'e701b125-d899-4d29-8720-baf40e82188c',
  targetGatewayId: 'example-host',
  authorityEpoch: 1,
  expiresAt: 10_000
} as const

function runtimeFor(bot: Bot): KnotportRuntimeService {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: startTask effect reads only runtime.bots.enabled and runtime.bots.list.
  return {
    bots: {
      enabled: () => true,
      list: () => [bot]
    }
  } as unknown as KnotportRuntimeService
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.startBotSession.mockResolvedValue('session-op-1')
})

describe('GatewayCommandSchema startTask launch', () => {
  it('accepts optional launch with model and effort options and preserves omitted launch', () => {
    expect(
      GatewayCommandSchema.safeParse({
        ...ENVELOPE,
        type: 'startTask',
        botId: 'bot-1',
        instruction: 'Summarize the repo status'
      }).success
    ).toBe(true)

    expect(
      GatewayCommandSchema.safeParse({
        ...ENVELOPE,
        type: 'startTask',
        botId: 'bot-1',
        instruction: 'Summarize the repo status',
        launch: { model: 'claude-sonnet-4-6', options: { effort: 'high' } }
      })
    ).toMatchObject({
      success: true,
      data: {
        type: 'startTask',
        botId: 'bot-1',
        launch: { model: 'claude-sonnet-4-6', options: { effort: 'high' } }
      }
    })
  })

  it('rejects malformed startTask launch payloads cleanly', () => {
    const invalidLaunches: unknown[] = [
      'sonnet',
      { model: '' },
      { model: 'bad\0value' },
      { model: 'claude-sonnet-4-6', extraField: 'nope' },
      { options: { effort: '' } },
      { options: { effort: 123 } },
      { options: { permissionMode: 'full-access' } },
      { options: { model: 'claude-sonnet-4-6' } },
      {
        options: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`key${i}`, 'value']))
      }
    ]
    for (const launch of invalidLaunches) {
      expect(
        GatewayCommandSchema.safeParse({
          ...ENVELOPE,
          type: 'startTask',
          botId: 'bot-1',
          instruction: 'Run check',
          launch
        }).success
      ).toBe(false)
    }
  })
})

describe('createGatewayCommandEffect startTask launch seeding', () => {
  const context = {
    actor: { accountId: 'owner', deviceId: 'phone-1' },
    channel: 'pairedDevice' as const,
    operationId: 'op-task-1',
    admittedAt: 1000,
    admit: () => undefined
  }

  it('seeds startBotSession with command.launch on cold start without mutating the bot', async () => {
    const bot = makeTestBot({
      id: 'bot-1',
      agent: 'claude',
      launch: { model: 'claude-opus-4-6', options: { effort: 'low' } }
    })
    const onLaunch = vi.fn()
    const apply = createGatewayCommandEffect(runtimeFor(bot), onLaunch)
    const command = GatewayCommandSchema.parse({
      ...ENVELOPE,
      type: 'startTask',
      botId: bot.id,
      instruction: 'Draft the release checklist',
      launch: { model: 'claude-sonnet-4-6', options: { effort: 'high' } }
    })
    if (command.type !== 'startTask') {
      throw new Error('Expected startTask command')
    }

    const outcome = await apply(command, context)

    expect(outcome).toMatchObject({ status: 'applied', resourceId: 'gateway-task:op-task-1' })
    expect(onLaunch).toHaveBeenCalledWith('op-task-1', true)
    expect(mocks.startBotSession).toHaveBeenCalledTimes(1)
    const [, passedBot, passedInput] = mocks.startBotSession.mock.calls[0]!
    expect(passedBot).toMatchObject({
      id: bot.id,
      agent: 'claude',
      launch: { model: 'claude-sonnet-4-6', options: { effort: 'high' } }
    })
    expect(passedInput).toMatchObject({ sessionId: 'op-task-1', background: true })
    // Original stored bot remains unchanged.
    expect(bot.launch).toEqual({ model: 'claude-opus-4-6', options: { effort: 'low' } })
  })

  it('preserves existing bot launch defaults when command.launch is omitted', async () => {
    const bot = makeTestBot({
      id: 'bot-1',
      agent: 'claude',
      launch: { model: 'claude-opus-4-6', options: { effort: 'medium' } }
    })
    const apply = createGatewayCommandEffect(runtimeFor(bot), vi.fn())
    const command = GatewayCommandSchema.parse({
      ...ENVELOPE,
      type: 'startTask',
      botId: bot.id,
      instruction: 'Check nightly build'
    })
    if (command.type !== 'startTask') {
      throw new Error('Expected startTask command')
    }

    const outcome = await apply(command, context)

    expect(outcome).toMatchObject({ status: 'applied', resourceId: 'gateway-task:op-task-1' })
    expect(mocks.startBotSession).toHaveBeenCalledTimes(1)
    const [, passedBot] = mocks.startBotSession.mock.calls[0]!
    expect(passedBot).toBe(bot)
  })
})
