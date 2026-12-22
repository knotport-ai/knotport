import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextAdapterRegistry } from '../../../context-adapters/context-adapter-registry'
import { ContextApprovalQueue } from '../../../context-adapters/context-approval-queue'
import { ContextIndexDb } from '../../../context-adapters/context-index-db'
import { MOBILE_RPC_METHOD_ALLOWLIST } from '../server/runtime-rpc-mobile-method-allowlist'
import type { RpcContext } from '../core'

const held = vi.hoisted((): { queue: unknown } => ({ queue: null }))
vi.mock('../../../context-adapters/context-adapter-runtime', () => ({
  getContextAdapterRuntime: () => ({ approvalQueue: held.queue })
}))

const { CONTEXT_ADAPTER_METHODS } = await import('./context-adapters')

const APPROVAL_METHODS = [
  'contextAdapters.listPendingApprovals',
  'contextAdapters.approveWriteRequest',
  'contextAdapters.rejectWriteRequest'
]
// A phone may also read who uses each account. It has its own tests, and changes nothing.
const PHONE_METHODS = [...APPROVAL_METHODS, 'contextAdapters.listAccountUsage']

const PHONE: Partial<RpcContext> = {
  pairedDeviceId: 'phone-1',
  callerScope: { kind: 'mobile' },
  caller: { kind: 'paired-device', deviceId: 'phone-1' }
}

const REFUSED: [string, Partial<RpcContext>][] = [
  [
    'a paired device an agent uses',
    { caller: { kind: 'paired-device', deviceId: 'd', agent: true } }
  ],
  [
    "a teammate's share",
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only the kind.
    { callerScope: { kind: 'bot-share', deviceId: 'd', shareId: 's' } as never }
  ],
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers only ask whether there is a plugin.
  ['a plugin', { plugin: { id: 'p' } as never }],
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers only ask whether there is an agent.
  ['an agent session', { agentPrincipal: { kind: 'session', sessionId: 's' } as never }],
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only the kind.
  ['a write already approved', { caller: { kind: 'approved-write' } as never }],
  ['an external agent through the hub', { caller: { kind: 'mcp-hub', clientId: 'ext_1' } }]
]

let db: ContextIndexDb
let queue: ContextApprovalQueue

function call(name: string, params: unknown, context: Partial<RpcContext>): Promise<unknown> {
  const method = CONTEXT_ADAPTER_METHODS.find((entry) => entry.name === name)
  if (!method) {
    throw new Error(`No method ${name}`)
  }
  const runtime = { bots: { list: () => [{ id: 'b1' }, { id: 'super', chiefOfStaff: {} }] } }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only the runtime's bots.
  const full = { runtime, ...context } as unknown as RpcContext
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each case gives its method the parameters it takes.
  return (async (): Promise<unknown> => await method.handler(params as never, full))()
}

function enqueue(overrides: Record<string, unknown> = {}) {
  return queue.enqueue({
    botId: 'b1',
    connectorId: 'gmail',
    action: 'google.gmail.send',
    payload: {},
    summary: 'Send the draft',
    ...overrides
  })
}

beforeEach(() => {
  db = new ContextIndexDb(':memory:')
  queue = new ContextApprovalQueue({
    indexDb: db,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: no request here is run, so the registry reads nothing.
    registry: new ContextAdapterRegistry(db, {} as never)
  })
  held.queue = queue
})
afterEach(() => db.close())

describe('approving writes from the phone', () => {
  it("lets the owner's phone list and decline, and records that it was the phone", async () => {
    const request = enqueue()
    expect(await call(APPROVAL_METHODS[0]!, {}, PHONE)).toMatchObject({
      approvals: [{ id: request.id, needsYouBotId: 'b1' }]
    })
    expect(await call(APPROVAL_METHODS[2]!, { requestId: request.id }, PHONE)).toMatchObject({
      status: 'rejected'
    })
    expect(db.listAuditLogs('b1').some((row) => row.purpose?.includes('via=phone'))).toBe(true)
  })

  it('lists an external agent under the Superagent and shortens long arguments', async () => {
    enqueue({
      botId: 'external_client:ext_1',
      principalType: 'external_client',
      replay: { method: 'google.gmail.sendMessage', params: { body: 'x'.repeat(9_000) } }
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the answer is what the method is declared to return.
    const { approvals } = (await call(APPROVAL_METHODS[0]!, {}, PHONE)) as {
      approvals: { needsYouBotId: string; replay: { params: { body: string } } }[]
    }
    expect(approvals[0]?.needsYouBotId).toBe('super')
    expect(approvals[0]?.replay.params.body.length).toBeLessThan(4_100)
    expect(queue.listPendingApprovals()[0]?.replay?.params.body).toHaveLength(9_000)
  })

  it.each(REFUSED)('refuses %s', async (_who, context) => {
    const request = enqueue()
    for (const name of APPROVAL_METHODS) {
      await expect(call(name, { requestId: request.id }, context)).rejects.toThrow(
        'Only the host owner'
      )
    }
    expect(queue.getRequest(request.id)?.status).toBe('pending')
  })

  it('keeps every other context adapter method off the phone', async () => {
    for (const { name } of CONTEXT_ADAPTER_METHODS) {
      expect(MOBILE_RPC_METHOD_ALLOWLIST.has(name), name).toBe(PHONE_METHODS.includes(name))
      if (!PHONE_METHODS.includes(name)) {
        await expect(call(name, {}, PHONE), name).rejects.toThrow()
      }
    }
  })
})
