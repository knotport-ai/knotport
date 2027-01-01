import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BOT_CODE_WORK_REFUSAL } from '../../../../shared/bots/bot-code-work'
import { OWNER_ACTS_FOR } from '../../../../shared/bots/bot-acts-for'
import type { BotWriteTurn } from '../../../bots/bot-owner-writes'
import type { BotActingTurn } from '../../../bots/bot-request-asker'
import { clearSessionTaint, markSessionTainted } from '../../../security/taint-policy'
import type { RpcContext } from '../core'
import type * as BotsVerifiedCaller from './bots-verified-caller'
import { assertMayChangeCodeWork } from './bots-code-work-gate'

const running = vi.hoisted((): { turn: unknown } => ({ turn: null }))
vi.mock('./bot-write-turn', () => ({ readBotWriteTurn: async () => running.turn }))
vi.mock('./bots-verified-caller', async (importOriginal) => ({
  ...(await importOriginal<typeof BotsVerifiedCaller>()),
  botOfVerifiedCaller: () => ({ id: 'docs' })
}))

/** The turn running in the bot's chat: its owner's own message, unless `turn` says otherwise. */
function runs(turn: Partial<BotActingTurn> = {}, inConversation = false): void {
  const owner: BotActingTurn = {
    rootItemId: 'm1',
    askers: [...OWNER_ACTS_FOR],
    askedBy: [...OWNER_ACTS_FOR],
    request: 'Do the work yourself from now on',
    actingOnRequestId: null,
    requestIds: [],
    wokenAt: null
  }
  const write: BotWriteTurn = { bot: { name: 'Docs' }, turn: { ...owner, ...turn }, inConversation }
  running.turn = write
}

/** `chat`: the call comes from an agent in the bot's own chat. */
function change(context: Partial<RpcContext>, chat = false, botId: string | undefined = 'docs') {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate reads only who calls.
  const call = {
    runtime: {},
    ...context,
    ...(chat ? { orchestrationCompatibilityEvidence: { agentSessionId: 'docs-home' } } : {})
  } as RpcContext
  return assertMayChangeCodeWork(call, botId)
}
const MEMBER = {
  kind: 'person',
  source: 'slack',
  userId: 'U1',
  workspaceId: 'T1',
  role: 'member'
} as const
const CLI = { caller: { kind: 'local-cli' } } as const

beforeEach(() => runs())
afterEach(() => clearSessionTaint('docs-home'))

it('lets the owner choose in Knotport, on their phone and in their own shell', async () => {
  await expect(change({ caller: { kind: 'desktop' } })).resolves.toBeUndefined()
  await expect(
    change({
      caller: { kind: 'paired-device', deviceId: 'phone' },
      callerScope: { kind: 'mobile' }
    })
  ).resolves.toBeUndefined()
  await expect(change(CLI)).resolves.toBeUndefined()
})

it('lets a bot change its own answer, or the default, while its owner asks it to', async () => {
  await expect(change(CLI, true)).resolves.toBeUndefined()
  await expect(change(CLI, true, undefined)).resolves.toBeUndefined()
})

it.each<[string, () => void]>([
  ['an automation', () => runs({ automationRun: true })],
  ["a worker's report", () => runs({ readBack: true })],
  ['someone in a connected conversation', () => runs({}, true)],
  ['another person', () => runs({ askers: [MEMBER] })],
  ['a device Knotport cannot place', () => runs({ typedByAnother: true })],
  ['no turn at all', () => void (running.turn = null)],
  ['a chat that read untrusted content', () => markSessionTainted('docs-home', 'page')]
])('refuses a bot woken by %s', async (_who, set) => {
  set()
  await expect(change(CLI, true)).rejects.toThrow(BOT_CODE_WORK_REFUSAL)
})

it("refuses another bot's answer, a teammate and an agent on a paired device", async () => {
  await expect(change(CLI, true, 'api')).rejects.toThrow(BOT_CODE_WORK_REFUSAL)
  await expect(
    change({
      caller: { kind: 'desktop' },
      callerScope: { kind: 'bot-share', botId: 'docs', accountId: 'a', workspaceTier: true }
    })
  ).rejects.toThrow(BOT_CODE_WORK_REFUSAL)
  await expect(
    change({ caller: { kind: 'paired-device', deviceId: 'laptop', agent: true } })
  ).rejects.toThrow(BOT_CODE_WORK_REFUSAL)
})
