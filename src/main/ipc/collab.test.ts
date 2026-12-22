import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COLLAB_IPC_CHANNELS } from '../../shared/collab/collab-ipc'
import {
  collabTestHost,
  PROJECT,
  WORKTREE,
  type CollabTestHost
} from '../collab/testing/collab-host.test-fixture'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { registerCollabHandlers } from './collab'

vi.mock('electron', () => ({ ipcMain: {} }))
vi.mock('./ui', () => ({ sendToTrustedUIRenderer: vi.fn() }))

let host: CollabTestHost
type Handler = Parameters<IpcHandleRegistrar['handle']>[1]
let handlers: Map<string, Handler>
// These handlers never read the event.
const EVENT: never = undefined!
const call = async (channel: string, raw: unknown) => handlers.get(channel)!(EVENT, raw)

beforeEach(() => {
  host = collabTestHost({ botId: null })
  handlers = new Map()
  registerCollabHandlers(() => host.service, {
    handle: (channel, listener) => void handlers.set(channel, listener)
  })
})
afterEach(() => host.dispose())

const snapshot = (projectIds: string[], worktreeIds: string[]) =>
  call(COLLAB_IPC_CHANNELS.snapshot, { projectIds, worktreeIds })

describe('collab window handlers', () => {
  it('finds the Project from a bot or a checkout, once, and nothing for a stranger', async () => {
    host.service.propose(host.caller('a'), { claim: 'Host ids are 22 long' })
    const seen = await snapshot([PROJECT.id], [WORKTREE])
    expect(seen).toMatchObject({ consensus: [{ state: 'proposed', text: 'Host ids are 22 long' }] })
    expect(await snapshot([], [WORKTREE])).toEqual(seen)
    expect(await snapshot(['p9'], ['r9::/elsewhere'])).toEqual({ consensus: [], signals: [] })
  })

  it('writes an owner decision, and nothing over a change the window has not seen', async () => {
    const { id, version } = host.service.propose(host.caller('a'), { claim: 'It is 22 long' })
    const entry = { projectId: PROJECT.id, id }
    expect(
      await call(COLLAB_IPC_CHANNELS.ratify, { ...entry, expectedVersion: version - 1 })
    ).toEqual({ ok: false, reason: 'stale' })
    expect(await call(COLLAB_IPC_CHANNELS.ratify, { ...entry, expectedVersion: version })).toEqual({
      ok: true
    })
    expect(host.service.consensus.read(PROJECT.id).byId.get(id)).toMatchObject({
      state: 'active',
      authority: 'owner'
    })
    expect(await call(COLLAB_IPC_CHANNELS.resolve, { ...entry, choice: 'side_a' })).toEqual({
      ok: false,
      reason: 'refused'
    })
  })

  it('settles a conflict from the sidebar', async () => {
    host.service.setSignal(host.caller('b'), {
      intent: 'Test host ids',
      touching: [],
      assumes: ['It is 16 long'],
      state: 'editing'
    })
    const [signal] = host.service.signals.list(PROJECT.id)
    const { id } = host.service.challenge(host.caller('a'), {
      target: { signal: signal!.id },
      because: 'It is 22 long'
    })
    expect(await snapshot([PROJECT.id], [])).toMatchObject({
      consensus: [
        { id, state: 'conflicting', conflict: { sides: ['Worker a', 'Worker b'], needsYou: null } }
      ]
    })
    const entry = { projectId: PROJECT.id, id, choice: 'not_conflict' }
    expect(await call(COLLAB_IPC_CHANNELS.resolve, entry)).toEqual({ ok: true })
    expect(await snapshot([PROJECT.id], [])).toMatchObject({ consensus: [] })
  })
})
