import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HUB_TOOL_CATALOG } from '../../shared/mcp-hub/hub-tool-catalog'
import type { HubCallAnswer } from '../../shared/mcp-hub/hub-tool-result'
import { installApprovedWriteHost } from '../context-adapters/approved-write-host'
import {
  createContextAdapterRuntime,
  type ContextAdapterRuntime
} from '../context-adapters/context-adapter-runtime'
import { seedExternalClientGrants } from '../context-adapters/external-client-grants'
import type { HubToolCall } from './hub-tool-call'
import { McpHubService } from './mcp-hub-service'

let context: ContextAdapterRuntime
let token: string
let hub: McpHubService
const run = vi.fn<(call: HubToolCall) => Promise<unknown>>()

function resultOf(answer: HubCallAnswer) {
  if (answer.kind !== 'result') {
    throw new Error(answer.message)
  }
  return answer.result
}

beforeEach(() => {
  run.mockReset()
  context = createContextAdapterRuntime({ dbPath: ':memory:', host: {} })
  installApprovedWriteHost({
    callAsOwner: async () => ({}),
    actAsAskingBot: async () => null,
    hasBot: () => true,
    asked: () => undefined,
    settled: () => undefined
  })
  const made = context.indexDb.externalClients.create({
    agent: 'claude',
    label: 'Claude Code',
    transport: 'stdio'
  })
  token = made.token
  seedExternalClientGrants(context.indexDb.grants, made.client.id, ['knotport_network'])
  hub = new McpHubService({
    store: context,
    accountsOf: async () => [],
    repoOf: async () => null,
    yieldsOf: async () => ({}),
    run
  })
})

afterEach(() => {
  installApprovedWriteHost(null)
  context.indexDb.close()
})

describe('knotport_network hub tools', () => {
  it('offers search, inspect, publish, update, unpublish, share links and negotiation', async () => {
    const offered = (await hub.listTools(token)).map((tool) => tool.name)
    expect(offered.filter((name) => name.startsWith('knotport_network_'))).toEqual([
      'knotport_network_search',
      'knotport_network_inspect',
      'knotport_network_publish',
      'knotport_network_update',
      'knotport_network_unpublish',
      'knotport_network_share_link',
      'knotport_network_negotiate'
    ])
  })

  it('never offers an order decision to an agent', () => {
    const methods = HUB_TOOL_CATALOG.map((tool) => tool.method)
    expect(methods.filter((method) => method.startsWith('ucp.checkouts.'))).toEqual([])
  })

  it('answers a search with structured content and the same as text', async () => {
    const items = [{ resource_id: 'res-1', artifact_kinds: ['wasm'], risk_tier: 'R2' }]
    run.mockResolvedValue(items)
    const answer = resultOf(
      await hub.callTool({
        clientToken: token,
        name: 'knotport_network_search',
        arguments: { artifactKind: 'wasm', maxRiskTier: 'R2' },
        waitMs: 0
      })
    )
    expect(run.mock.calls[0]?.[0]).toMatchObject({
      method: 'ucp.resources.discover',
      params: { artifactKind: 'wasm', maxRiskTier: 'R2' }
    })
    expect(answer.content.at(-1)?.text).toBe(JSON.stringify(items))
    expect(answer.structuredContent).toBeDefined()
  })

  it('holds a publish for the owner even before any write grant is widened', async () => {
    const answer = resultOf(
      await hub.callTool({
        clientToken: token,
        name: 'knotport_network_publish',
        arguments: { path: '/work/pdf-tools', title: 'PDF tools' },
        waitMs: 0
      })
    )
    expect(answer.structuredContent).toMatchObject({ status: 'waiting_for_owner' })
    expect(run).not.toHaveBeenCalled()
    const [request] = context.approvalQueue.listPendingApprovals()
    expect(request?.summary).toBe('Publish to Knotport Network: PDF tools')
  })
})
