import { expect, it, onTestFinished, vi } from 'vitest'
import { agentSessionConversationView } from '../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { record, listing } from './agent-model-catalog-account-list-test-support'
import { createAgentModelCatalogService } from './agent-model-catalog-service'
import { AgentModelCatalogStore } from './agent-model-catalog-store'
import type { AgentModelCatalogProbe } from './agent-model-catalog-discovery'
import type { AgentModelCatalogSuccess } from './agent-model-catalog-entry'

const home = (id: string) => ({ variable: 'CLAUDE_CONFIG_DIR', path: `/fixture/${id}` })
const signedOut = { reason: 'notSignedIn', account: 'managed' } as const
const signedIn = listing(['fixture-model'])
const negative = { ...signedIn, unavailable: signedOut }

function catalog() {
  const store = new AgentModelCatalogStore({ now: () => 1_000 })
  const lookup = (id: string) => ({ ...record(id, 'claude'), accountHome: home(id) })
  const probe = vi
    .fn<(path: string) => Promise<AgentModelCatalogSuccess>>()
    .mockResolvedValue(negative)
  const list: AgentModelCatalogProbe = Object.assign(async () => negative, {
    resolve: async (account: unknown) => {
      if (
        !account ||
        typeof account !== 'object' ||
        !('path' in account) ||
        typeof account.path !== 'string'
      ) {
        throw new Error('Fixture did not resolve an account path')
      }
      const path = account.path
      return { identity: { command: 'fixture-claude' }, run: () => probe(path) }
    }
  })
  const service = createAgentModelCatalogService({
    store,
    getConversation: (id) => agentSessionConversationView(lookup(id)),
    getRecord: lookup,
    drivesRecord: () => true,
    recordWorkspacePath: async () => '/fixture/project',
    resolveAccountHome: async () => home('a'),
    probes: { claude: list }
  })
  onTestFinished(() => service.stop())
  const read = (id: string, relist?: true) =>
    service.read({ agent: 'claude', sessionId: id, waitForListing: true, progress: false, relist })
  return { read, store, probe }
}

it('invalidates a confirmed managed login only on that account and host', async () => {
  const { read, store, probe } = catalog()
  const otherHost = catalog()
  expect((await read('a')).unavailable).toEqual(signedOut)
  expect((await read('b')).unavailable).toEqual(signedOut)
  expect((await otherHost.read('a')).unavailable).toEqual(signedOut)
  store.claudeAccountAuthChanged(home('a').path)
  probe.mockResolvedValue(signedIn)

  expect((await read('a')).unavailable).toBeUndefined()
  expect((await read('b')).unavailable).toEqual(signedOut)
  expect((await otherHost.read('a')).unavailable).toEqual(signedOut)
  expect(probe.mock.calls).toEqual([['/fixture/a'], ['/fixture/b'], ['/fixture/a']])
  expect(otherHost.probe).toHaveBeenCalledTimes(1)
})

it('a later explicit refresh replaces an in-flight older check and can detect a subsequent logout', async () => {
  const { read, probe } = catalog()
  expect((await read('a')).unavailable).toEqual(signedOut)
  const started = Promise.withResolvers<void>()
  const delayed = Promise.withResolvers<AgentModelCatalogSuccess>()
  probe.mockImplementationOnce(() => {
    started.resolve()
    return delayed.promise
  })
  const older = read('a', true)
  try {
    await started.promise
    probe.mockResolvedValue(signedIn)
    expect((await read('a', true)).unavailable).toBeUndefined()
    delayed.resolve(negative)
    await older
    expect((await read('a')).unavailable).toBeUndefined()

    probe.mockResolvedValue(negative)
    expect((await read('a', true)).unavailable).toEqual(signedOut)
  } finally {
    delayed.resolve(negative)
  }
})

it('an inconclusive refresh does not reissue the previous signed-out verdict', async () => {
  const { read, probe } = catalog()
  expect((await read('a')).unavailable).toEqual(signedOut)
  probe.mockRejectedValue(new Error('Fixture timed out'))
  expect((await read('a', true)).unavailable).toBeUndefined()
})
