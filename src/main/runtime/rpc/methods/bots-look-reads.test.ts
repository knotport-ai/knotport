// A look may read its own bot's records and nobody else's, unless its owner made it the coordinator.
import { afterEach, describe, expect, it } from 'vitest'
import { bot, superagent } from '../../../bots/goals/goal-rollup-journey.test-fixture'
import { on, openJourney, type Journey } from '../../../bots/goals/goal-journey.test-fixture'
import { beginRun } from '../../../bots/bot-look-around-state'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../../shared/bots/chief-of-staff-policy'
import { eraseRpcMethods, type RpcContext } from '../core'
import { BOT_CHATS_METHODS } from './bots-chats'
import { BOT_ITEMS_METHODS } from './bots-items'
import { assertLookReadsOwn, LOOK_READS_OWN } from './bots-look-reads'
import { CALLER_MISMATCH } from './bots-verified-caller'

let journey: Journey
afterEach(() => journey.close())

const SCOPES = DEFAULT_CHIEF_OF_STAFF_CONFIG.scopes

function open(chief = superagent()): void {
  journey = openJourney([bot('docs'), bot('api'), chief])
  for (const { id } of journey.runtime.bots.list()) {
    journey.runtime.lookAround.update(id, (state) => ({
      state: beginRun(state, `look-${id}`, on(0, 10)),
      result: null
    }))
  }
}

type ContextParts = Omit<Partial<RpcContext>, 'orchestrationCaller'> & {
  orchestrationCaller?: { sessionId: string }
}

const contextOf = (over: ContextParts = {}): RpcContext =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these methods read only the runtime's bots, items and looks, and the parts named here.
  ({ runtime: journey.runtime, ...over }) as unknown as RpcContext

const reads = (looking: string | undefined, botId: string, over: ContextParts = {}) =>
  assertLookReadsOwn(contextOf(over), looking, botId)

describe('what a look may read', () => {
  it('is its own bot’s records', () => {
    open()
    expect(() => reads('look-docs', 'docs')).not.toThrow()
    expect(() => reads('look-docs', 'api')).toThrow(LOOK_READS_OWN)
  })

  it('is every bot’s for the Superagent, for as long as its owner lets it see them', () => {
    open()
    expect(() => reads('look-chief', 'api')).not.toThrow()
    journey.close()
    const chiefOfStaff = { ...DEFAULT_CHIEF_OF_STAFF_CONFIG, scopes: { ...SCOPES, bots: false } }
    open(superagent({ chiefOfStaff }))
    expect(() => reads('look-chief', 'api')).toThrow(LOOK_READS_OWN)
  })

  it('stays as it was for a chat, and for the owner', () => {
    open()
    expect(() => reads('home-docs', 'api')).not.toThrow()
    expect(() => reads(undefined, 'api')).not.toThrow()
  })

  it('goes by the session the host knows, and refuses a call that claims another', () => {
    open()
    const orchestrationCaller = { sessionId: 'look-docs' }
    expect(() => reads(undefined, 'api', { orchestrationCaller })).toThrow(LOOK_READS_OWN)
    expect(() => reads('home-docs', 'api', { orchestrationCaller })).toThrow(CALLER_MISMATCH)
  })

  it('holds for the lists and items a look asks for by command', async () => {
    open()
    const item = journey.items.add(
      {
        ownerBotId: 'api',
        chatId: 'home-api',
        source: { kind: 'home', title: null },
        title: 'Fix the import',
        status: 'working',
        links: []
      },
      { kind: 'bot', botId: 'api', chatId: 'home-api' }
    )
    const methods = eraseRpcMethods([...BOT_ITEMS_METHODS, ...BOT_CHATS_METHODS])
    const call = async (name: string, input: Record<string, unknown>) => {
      const method = methods.find((entry) => entry.name === name)!
      return method.handler(
        method.params?.parse(input),
        contextOf({ caller: { kind: 'local-cli' } })
      )
    }
    const callerSessionId = 'look-docs'
    await expect(call('bots.items.list', { callerSessionId, botId: 'api' })).rejects.toThrow(
      LOOK_READS_OWN
    )
    await expect(
      call('bots.items.show', { callerSessionId, item: item.uid, botId: 'api' })
    ).rejects.toThrow(LOOK_READS_OWN)
    await expect(call('bots.chats', { callerSessionId, botId: 'api' })).rejects.toThrow(
      LOOK_READS_OWN
    )
    await expect(call('bots.items.list', { callerSessionId })).resolves.toMatchObject({ items: [] })
    await expect(
      call('bots.items.list', { callerSessionId: 'look-chief', botId: 'api' })
    ).resolves.toMatchObject({ items: [{ title: 'Fix the import' }] })
  })
})
