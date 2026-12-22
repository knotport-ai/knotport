import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createKnotportSessionId } from '../../../../shared/agent-session/identity/knotport-session-address'
import {
  COLLAB_READ_METHOD_NAMES,
  COLLAB_WRITE_METHOD_NAMES
} from '../../../../shared/collab/collab-methods'
import {
  collabTestHost,
  PROJECT,
  REPO_PATH,
  WORKTREE,
  type CollabTestHost
} from '../../../collab/testing/collab-host.test-fixture'
import type { OrchestrationSessionCaller } from '../../orchestration/addressing/orchestration-caller-identity'
import type { RpcContext } from '../core'
import { COLLAB_METHODS } from './collab'

let host: CollabTestHost
let tainted: Set<string>
vi.mock('../../../collab/collab-runtime', () => ({ collabServiceOf: () => host.service }))
vi.mock('../../../security/taint-policy', async (original) => ({
  ...(await original<object>()),
  isSessionTainted: (sessionId: string) => tainted.has(sessionId)
}))

beforeEach(() => {
  host = collabTestHost()
  tainted = new Set()
})
afterEach(() => host.dispose())

function session(pane: string, workspaceId = WORKTREE): OrchestrationSessionCaller {
  let uuid = 0
  const id = createKnotportSessionId(
    () => `${String(pane.charCodeAt(0)).padStart(8, '0')}-1111-4111-8111-11111111111${uuid++}`
  )
  return {
    address: `knotport_session_id:${id}`,
    terminalHandle: null,
    paneKey: `pane-${pane}`,
    knotportSessionId: id,
    sessionId: id,
    workspaceId
  }
}

function context(caller: RpcContext['orchestrationCaller'], extra: Partial<RpcContext> = {}) {
  const runtime = {
    requireStore: () => ({
      getProjects: () => [PROJECT],
      getRepo: (id: string) => (id === 'r1' ? { id, path: REPO_PATH } : undefined)
    }),
    getOrchestrationDb: () => host.db,
    verifyOrchestrationCompatibilityCaller: () => null,
    bots: { enabled: () => false, list: () => [], get: () => undefined }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: collab methods read only the runtime parts above.
  return { runtime, orchestrationCaller: caller, ...extra } as unknown as RpcContext
}

async function call(name: string, input: unknown, ctx: RpcContext): Promise<unknown> {
  const method = COLLAB_METHODS.find((entry) => entry.name === name)
  if (!method) {
    throw new Error(`No method ${name}`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the params were just parsed by this method's own schema.
  return (method.handler as (params: unknown, ctx: RpcContext) => unknown)(
    method.params?.parse(input),
    ctx
  )
}
const signal = { intent: 'Work on host ids', assumes: ['It is 22 long'] }
const signals = () => host.service.signals.list(PROJECT.id)

describe('who may use collab', () => {
  it('knows the caller only from the session Knotport verified', async () => {
    await call(
      'collab.signal.set',
      { ...signal, paneKey: 'pane-z', label: 'The owner', projectId: 'p9' },
      context(session('a'))
    )
    expect(signals()).toMatchObject([{ paneKey: 'pane-a', projectId: 'p1', label: 'Agent' }])
  })

  it.each([
    ['a paired device', () => context(session('a'), { pairedDeviceId: 'device_1' })],
    ['no verified agent', () => context(undefined)],
    [
      'another computer',
      () =>
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the caller's kind is read.
        context({ kind: 'peer' } as RpcContext['orchestrationCaller'])
    ],
    [
      'a turn for someone else',
      () => {
        const caller = session('a')
        tainted.add(caller.sessionId)
        return context(caller)
      }
    ]
  ])('refuses writes from %s and tells it nothing', async (_who, make) => {
    host.service.propose(host.caller('b'), { claim: 'Host ids are 22 long' })
    const [entry] = host.service.consensus.read(PROJECT.id).entries
    host.service.ratify(PROJECT.id, entry!.id)
    host.service.setSignal(host.caller('b'), { ...signal, touching: [], state: 'editing' })
    const ctx = make()
    await expect(call('collab.signal.set', signal, ctx)).rejects.toThrow('Only an agent')
    await expect(call('collab.consensus.propose', { claim: 'x' }, ctx)).rejects.toThrow()
    await expect(
      call('collab.consensus.challenge', { id: '1', because: 'x' }, ctx)
    ).rejects.toThrow()
    expect(await call('collab.signal.list', {}, ctx)).toEqual({ signals: [] })
    expect(await call('collab.consensus.read', { id: '1' }, ctx)).toEqual({
      lines: [],
      more: 0,
      consensus: null
    })
  })

  it('refuses a write outside every Project', async () => {
    await expect(
      call('collab.signal.set', signal, context(session('a', 'r9::/elsewhere')))
    ).rejects.toThrow('This folder is not part of a Project.')
  })

  it('refuses a challenge to its own signal', async () => {
    const ctx = context(session('a'))
    await call('collab.signal.set', signal, ctx)
    await expect(
      call('collab.consensus.challenge', { signalId: signals()[0]!.id, because: 'x' }, ctx)
    ).rejects.toThrow('You cannot challenge your own signal.')
  })

  it('leaves every decision out of what agents can call', async () => {
    const names = COLLAB_METHODS.map((method) => method.name)
    expect(names.toSorted()).toEqual(
      [...COLLAB_READ_METHOD_NAMES, ...COLLAB_WRITE_METHOD_NAMES].toSorted()
    )
    expect(names.join(' ')).not.toMatch(/ratify|resolve|withdraw|downgrade/)
    await call('collab.consensus.propose', { claim: 'Host ids are 22 long' }, context(session('a')))
    expect(host.service.consensus.read(PROJECT.id).entries).toMatchObject([{ state: 'proposed' }])
  })
})
