import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { BotModelPolicyStore } from '../../../bots/bot-model-policy-store'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import type { RpcCallerIdentity } from '../callers/rpc-caller-identity'
import type { RpcCallerScope } from '../callers/rpc-caller-scope'
import { denyRpcMethodForCaller } from '../callers/rpc-caller-scope'
import type { RpcContext } from '../core'
import { BOT_MODEL_POLICY_METHODS } from './bots-model-policy'
import { updateBot } from './bots-update'
import { hardenForThisTest } from '../../../security/nightly-hardening.test-fixture'

const [GET, SET] = BOT_MODEL_POLICY_METHODS
const TEAMMATE = {
  kind: 'bot-share',
  botId: 'bot_owned',
  accountId: 'acct-mate',
  workspaceTier: true
} as const

const PHONE: RpcCallerIdentity = { kind: 'paired-device', deviceId: 'phone-1' }
const PHONE_AGENT: RpcCallerIdentity = { kind: 'paired-device', deviceId: 'phone-1', agent: true }
const AGENT_SESSION: RpcCallerIdentity = {
  kind: 'agent-session',
  principalKind: 'bot',
  botId: 'bot_owned',
  sessionId: 'session-1',
  actsFor: 'owner',
  tainted: false
}

/** A call from `caller`, scoped as `callerScope`, into a host holding `runtime`. */
function contextOf(
  runtime: RpcContext['runtime'],
  caller: 'desktop' | 'local-cli' | RpcCallerIdentity,
  callerScope?: RpcCallerScope
): RpcContext {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these handlers read only the runtime, the caller's kind and its scope.
  return {
    caller: typeof caller === 'string' ? { kind: caller } : caller,
    ...(callerScope ? { callerScope } : {}),
    runtime
  } as RpcContext
}

function ownerHost(bots: Bot[]) {
  let saved: string | null = null
  const policies = new BotModelPolicyStore({
    read: () => saved,
    write: (text) => {
      saved = text
    }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only the bot list and the policy store.
  const runtime = {
    bots: { assertEnabled: () => {}, list: () => bots },
    botModelPolicies: policies
  } as unknown as RpcContext['runtime']
  return { runtime, policies, file: () => saved }
}

const bot = makeTestBot({ id: 'bot_owned', agent: 'claude' })
const conversationId = '0193a600-1122-7000-8abc-001122334499'

describe('bots.groupModelPolicy', () => {
  it('lets the owner read and set a conversation’s pick, saved on this computer only', async () => {
    const { runtime, file } = ownerHost([bot])
    const owner = contextOf(runtime, 'desktop', { kind: 'owner' })
    expect(await GET.handler({ botId: bot.id, conversationId }, owner)).toEqual({
      botId: bot.id,
      conversationId,
      policy: { mode: 'inherit' },
      answersOthers: true
    })
    const pinned = await SET.handler(
      {
        botId: bot.id,
        conversationId,
        policy: { mode: 'pin', setup: { agent: 'gemini', launch: { model: 'gemini-fixture' } } }
      },
      owner
    )
    expect(pinned).toMatchObject({ policy: { mode: 'pin' }, answersOthers: true })
    expect(JSON.parse(file() ?? '{}')).toEqual({
      version: 1,
      bots: {
        [bot.id]: {
          [conversationId]: {
            mode: 'pin',
            setup: { agent: 'gemini', launch: { model: 'gemini-fixture' } }
          }
        }
      }
    })
    expect(
      await SET.handler({ botId: bot.id, conversationId, policy: { mode: 'inherit' } }, owner)
    ).toMatchObject({ policy: { mode: 'inherit' }, answersOthers: true })
  })

  it('under Nightly hardening, tells the owner a pick that cuts no tools off answers nobody else', async () => {
    hardenForThisTest()
    const { runtime } = ownerHost([bot])
    expect(
      await SET.handler(
        { botId: bot.id, conversationId, policy: { mode: 'pin', setup: { agent: 'gemini' } } },
        contextOf(runtime, 'desktop', { kind: 'owner' })
      )
    ).toMatchObject({ answersOthers: false })
  })

  it('lets the owner’s paired phone read and set it, directly or through the paired desktop', async () => {
    const { runtime, file } = ownerHost([bot])
    for (const scope of [{ kind: 'mobile' }, { kind: 'mobile', delegated: true }] as const) {
      // The phone's allowlist routes both methods to the bot's host.
      for (const method of [GET, SET]) {
        expect(denyRpcMethodForCaller(scope, method.name, 'workspace', 'not-shared')).toBeNull()
      }
      const phone = contextOf(runtime, PHONE, scope)
      expect(
        await SET.handler(
          {
            botId: bot.id,
            conversationId,
            policy: { mode: 'allow', setups: [{ agent: 'codex' }, { agent: 'claude' }] }
          },
          phone
        )
      ).toMatchObject({ policy: { mode: 'allow' }, answersOthers: true })
      expect(await GET.handler({ botId: bot.id, conversationId }, phone)).toMatchObject({
        policy: { mode: 'allow', setups: [{ agent: 'codex' }, { agent: 'claude' }] }
      })
    }
    expect(JSON.parse(file() ?? '{}').bots[bot.id][conversationId].mode).toBe('allow')
  })

  it('refuses every agent caller, a teammate’s share and an unknown bot', async () => {
    const { runtime, policies } = ownerHost([bot])
    const params = {
      botId: bot.id,
      conversationId,
      policy: { mode: 'pin' as const, setup: { agent: 'codex' as const } }
    }
    const refused = [
      contextOf(runtime, 'local-cli'),
      contextOf(runtime, AGENT_SESSION),
      // The knotport CLI over a phone's pairing is an agent, not the owner using the phone.
      contextOf(runtime, PHONE_AGENT, { kind: 'mobile' }),
      contextOf(runtime, 'desktop', TEAMMATE),
      contextOf(runtime, PHONE, TEAMMATE)
    ]
    expect(denyRpcMethodForCaller(TEAMMATE, SET.name, 'workspace', 'not-shared')).not.toBeNull()
    for (const context of refused) {
      await expect(async () => SET.handler(params, context)).rejects.toThrow(
        "Only the bot's owner sets its model policy in a conversation, in Knotport."
      )
      await expect(async () => GET.handler(params, context)).rejects.toThrow(/Only the bot's owner/)
    }
    await expect(async () =>
      SET.handler({ ...params, botId: 'bot_elsewhere' }, contextOf(runtime, 'desktop'))
    ).rejects.toThrow('bot_not_found')
    expect(policies.get(bot.id, conversationId)).toEqual({ mode: 'inherit' })
  })
})

describe('bots.update fallbacks', () => {
  const host = (bots: Bot[]) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the refusals read only the bot list.
    ({ bots: { list: () => bots } }) as unknown as RpcContext['runtime']

  it('refuses a teammate’s share, and a list that names the primary or an agent twice', async () => {
    const runtime = host([bot])
    const teammate = contextOf(runtime, 'desktop', TEAMMATE)
    await expect(
      updateBot({ botId: bot.id, updates: { fallbacks: [{ agent: 'codex' }] } }, teammate)
    ).rejects.toThrow("Only the owner can change a bot's fallbacks.")
    // The owner's phone orders them as it already sets the primary agent; its checks still apply.
    await expect(
      updateBot(
        { botId: bot.id, updates: { fallbacks: [{ agent: 'claude' }] } },
        contextOf(runtime, PHONE, { kind: 'mobile' })
      )
    ).rejects.toThrow('listed once')

    const owner = contextOf(runtime, 'desktop', { kind: 'owner' })
    for (const fallbacks of [
      [{ agent: 'claude' as const }],
      [{ agent: 'codex' as const }, { agent: 'codex' as const, launch: { model: 'other' } }]
    ]) {
      await expect(updateBot({ botId: bot.id, updates: { fallbacks } }, owner)).rejects.toThrow(
        'Each fallback must be an agent other than the primary, listed once.'
      )
    }
    // Moving the primary onto a listed fallback is refused the same way, not silently dropped.
    await expect(
      updateBot(
        { botId: bot.id, updates: { agent: 'codex', fallbacks: [{ agent: 'codex' }] } },
        owner
      )
    ).rejects.toThrow('listed once')
  })
})

it('lets only the owner lift the acceptance their bot’s deliveries need', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the refusals read only the bot list.
  const runtime = { bots: { list: () => [bot] } } as unknown as RpcContext['runtime']
  for (const context of [
    contextOf(runtime, AGENT_SESSION),
    contextOf(runtime, PHONE_AGENT, { kind: 'mobile' }),
    contextOf(runtime, 'desktop', TEAMMATE)
  ]) {
    await expect(
      updateBot({ botId: bot.id, updates: { deliveries: 'close' } }, context)
    ).rejects.toThrow('Only the owner can change whether deliveries need their acceptance.')
  }
})

it('lets only the owner, or their phone, choose where a bot’s proposals go', async () => {
  const update = vi.fn(async () => bot)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the update reads only the bot list.
  const runtime = { bots: { list: () => [bot], update } } as unknown as RpcContext['runtime']
  const choices = [{ goalRollup: 'direct' as const }, { goalUrgentDirect: true }]
  for (const updates of choices) {
    for (const context of [
      contextOf(runtime, AGENT_SESSION),
      contextOf(runtime, 'local-cli'),
      contextOf(runtime, PHONE_AGENT, { kind: 'mobile' }),
      contextOf(runtime, 'desktop', TEAMMATE)
    ]) {
      await expect(updateBot({ botId: bot.id, updates }, context)).rejects.toThrow(
        'Only the owner can change where a bot’s proposals go.'
      )
    }
  }
  expect(update).not.toHaveBeenCalled()
  for (const context of [
    contextOf(runtime, 'desktop', { kind: 'owner' }),
    contextOf(runtime, PHONE, { kind: 'mobile' })
  ]) {
    await updateBot({ botId: bot.id, updates: choices[0]! }, context)
  }
  expect(update.mock.calls).toEqual([
    [bot.id, { goalRollup: 'direct' }],
    [bot.id, { goalRollup: 'direct' }]
  ])
})
