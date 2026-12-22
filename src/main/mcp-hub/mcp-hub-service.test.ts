import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import type { HubYields } from '../../shared/mcp-hub/hub-clients'
import type { HubCallAnswer } from '../../shared/mcp-hub/hub-tool-result'
import type { BotConnectorPermissionMode } from '../../shared/context-adapters/types'
import { TOKEN_SAMPLES } from '../../shared/security/credential-samples.fixture'
import { installApprovedWriteHost } from '../context-adapters/approved-write-host'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import { seedExternalClientGrants } from '../context-adapters/external-client-grants'
import {
  createContextAdapterRuntime,
  type ContextAdapterRuntime
} from '../context-adapters/context-adapter-runtime'
import type { HostCredentialResolver } from '../context-adapters/host-credential-resolver'
import type { ExternalClient } from './external-client-store'
import { HUB_CONNECTION_REMOVED } from './hub-refusals'
import { McpHubService } from './mcp-hub-service'
import type { HubToolCall } from './hub-tool-call'

const OWNER = { isOwner: true }
const GROUPS: HubToolGroup[] = ['gmail', 'github', 'linear', 'knotport_chat', 'host_mcp']

const signedIn = (...accounts: string[]): HostCredentialResolver => ({
  listAccounts: async () =>
    accounts.map((accountId) => ({ accountId, accountLabel: accountId, status: 'connected' })),
  resolve: async () => 'unused',
  disconnect: async () => undefined,
  isCopy: async () => false
})

let context: ContextAdapterRuntime
let client: ExternalClient
let token: string
let yields: HubYields
const run = vi.fn<(call: HubToolCall) => Promise<unknown>>()
const callAsOwner = vi.fn<(method: string, params: unknown) => Promise<unknown>>()
let hub: McpHubService

const grant = (
  group: HubToolGroup,
  mode: BotConnectorPermissionMode,
  scope: { allowedRepos?: string[]; accounts?: string[] } = {}
) =>
  context.indexDb.grants.put(externalClientPrincipalKey(client.id), group, {
    mode,
    principalType: 'external_client',
    ...(scope.allowedRepos ? { allowedRepos: scope.allowedRepos } : {}),
    ...(scope.accounts ? { scope: { accounts: scope.accounts } } : {})
  })

const call = (name: string, args: Record<string, unknown> = {}, waitMs = 0) =>
  hub.callTool({ clientToken: token, name, arguments: args, waitMs })

function resultOf(answer: HubCallAnswer) {
  if (answer.kind !== 'result') {
    throw new Error(answer.message)
  }
  return answer.result
}

const waitingId = (answer: HubCallAnswer): string => {
  expect(resultOf(answer).structuredContent).toMatchObject({ status: 'waiting_for_owner' })
  return String(resultOf(answer).structuredContent?.approvalId)
}

beforeEach(() => {
  run.mockReset().mockResolvedValue({ ok: true })
  callAsOwner.mockReset().mockResolvedValue({ messageRef: 'gmail:msg:1' })
  context = createContextAdapterRuntime({
    dbPath: ':memory:',
    host: {
      gmail: signedIn('owner@example.com', 'work@example.com'),
      github: signedIn('octo'),
      linear: signedIn('acme')
    }
  })
  installApprovedWriteHost({
    callAsOwner,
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
  client = made.client
  token = made.token
  yields = {}
  seedExternalClientGrants(context.indexDb.grants, client.id, GROUPS)
  hub = new McpHubService({
    store: context,
    accountsOf: async (group) =>
      ((await context.host[group]?.listAccounts()) ?? []).map(({ accountId }) => ({
        id: accountId,
        argument: group === 'linear' ? `ws-${accountId}` : accountId
      })),
    repoOf: async (slug) => (slug.startsWith('owner/') ? { selector: `id:${slug}` } : null),
    yieldsOf: async () => yields,
    run
  })
})

afterEach(() => {
  installApprovedWriteHost(null)
  context.indexDb.close()
})

describe('tools offered', () => {
  const names = async () => (await hub.listTools(token)).map((tool) => tool.name)

  it('offers what the grants allow', async () => {
    grant('github', 'off')
    grant('linear', 'read')
    const offered = await names()
    expect(offered.slice(0, 2)).toEqual(['knotport_whoami', 'knotport_approval_status'])
    expect(offered).toContain('gmail_send')
    expect(offered).toContain('linear_search')
    expect(offered).not.toContain('linear_comment')
    expect(offered.filter((name) => name.startsWith('github_'))).toEqual([])
    // Never granted at all.
    expect(offered.filter((name) => name.startsWith('google_drive_'))).toEqual([])
  })

  it("leaves a service to the agent's own server until the owner says otherwise", async () => {
    yields = { github: { to: { kind: 'local-mcp', name: 'github' }, managed: false } }
    expect((await names()).some((name) => name.startsWith('github_'))).toBe(false)
    const refused = resultOf(await call('github_get_item', { repo: 'owner/a', number: 1 }))
    expect(refused.isError).toBe(true)
    expect(refused.content[0].text).toContain(`this agent's own "github"`)
    yields = { github: { to: { kind: 'local-mcp', name: 'github' }, managed: true } }
    expect((await names()).some((name) => name.startsWith('github_'))).toBe(true)
  })

  it('offers nothing to an unknown or a removed client, and tells them the same', async () => {
    const unknown = await hub.callTool({ clientToken: 'kp_mcp_v1.ext_x.y', name: 'gmail_search' })
    context.indexDb.externalClients.revoke(client.id)
    expect(await hub.listTools(token)).toEqual([])
    expect(await call('gmail_search', { query: 'x' })).toEqual(unknown)
    expect(resultOf(unknown).content[0].text).toBe(HUB_CONNECTION_REMOVED)
  })
})

describe('calls', () => {
  it('runs a read at once', async () => {
    run.mockResolvedValue({ messages: [{ subject: 'Hello' }] })
    const answer = resultOf(await call('gmail_search', { query: 'from:ada' }))
    expect(run.mock.calls[0][0]).toEqual({
      method: 'google.gmail.search',
      params: { query: 'from:ada' },
      accountId: 'owner@example.com'
    })
    expect(answer).toEqual({
      content: [{ type: 'text', text: '{"messages":[{"subject":"Hello"}]}' }],
      structuredContent: { messages: [{ subject: 'Hello' }] }
    })
  })

  it('holds a write for the owner, then hands back what it did', async () => {
    const mail = { to: ['ada@example.com'], subject: 'Hi', body: 'Hello' }
    const id = waitingId(await call('gmail_send', mail))
    // The same write again is the same request.
    expect(waitingId(await call('gmail_send', mail))).toBe(id)
    expect(run).not.toHaveBeenCalled()

    const [request] = context.approvalQueue.listPendingApprovals()
    expect(request).toMatchObject({
      principalType: 'external_client',
      requesterLabel: 'Claude Code',
      accountId: 'owner@example.com',
      summary: 'Send an email "Hi" to ada@example.com'
    })
    const settled = hub.approvalStatus({ clientToken: token, approvalId: id, waitMs: 5_000 })
    await context.approvalQueue.approveWriteRequest({ requestId: id, caller: OWNER })
    expect(callAsOwner).toHaveBeenCalledOnce()
    const [method, params] = callAsOwner.mock.calls[0]
    expect(method).toBe('google.gmail.sendMessage')
    expect(params).toMatchObject({ ...mail, account: 'owner@example.com' })
    expect(await settled).toMatchObject({
      content: [{ text: 'Approved by the owner.' }, { text: '{"messageRef":"gmail:msg:1"}' }],
      structuredContent: { messageRef: 'gmail:msg:1' }
    })
  })

  it('answers a declined and a failed write as errors', async () => {
    const declined = waitingId(await call('gmail_send', { to: ['a@example.com'] }))
    context.approvalQueue.rejectWriteRequest({ requestId: declined, caller: OWNER })
    expect(await hub.approvalStatus({ clientToken: token, approvalId: declined })).toMatchObject({
      isError: true
    })
    callAsOwner.mockRejectedValue(new Error('Gmail refused it'))
    const failed = waitingId(await call('gmail_send', { to: ['b@example.com'] }))
    await context.approvalQueue.approveWriteRequest({ requestId: failed, caller: OWNER })
    expect(await hub.approvalStatus({ clientToken: token, approvalId: failed })).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'Gmail refused it' }]
    })
  })

  it("keeps one client from another's approvals", async () => {
    const id = waitingId(await call('gmail_send', { to: ['a@example.com'] }))
    const other = context.indexDb.externalClients.create({
      agent: 'codex',
      label: 'Codex',
      transport: 'stdio'
    })
    expect(
      await hub.approvalStatus({ clientToken: other.token, approvalId: id, waitMs: 0 })
    ).toMatchObject({ isError: true })
  })

  it('explains bad arguments without a stack', async () => {
    const answer = resultOf(
      await call('github_comment', { repo: 'owner/a', number: 'x', extra: 1 })
    )
    expect(answer.isError).toBe(true)
    expect(answer.content[0].text).toContain('number:')
    expect(answer.content[0].text).toContain('extra')
    expect(answer.content[0].text).not.toContain(' at ')
    expect(await call('no_such_tool')).toEqual({
      kind: 'unknownTool',
      message: 'Unknown tool: no_such_tool'
    })
  })

  it('says what is off and where the owner changes it', async () => {
    grant('gmail', 'read')
    const answer = resultOf(await call('gmail_send', { to: ['a@example.com'] }))
    expect(answer.content[0].text).toBe(
      'Claude Code may read Gmail but not change it. The owner can change this in Knotport → Settings → Connections → Claude Code.'
    )
    grant('gmail', 'off')
    expect(resultOf(await call('gmail_search', { query: 'x' })).content[0].text).toContain(
      'Gmail is off for Claude Code.'
    )
  })

  it('writes on GitHub only where the allowlist says, and still asks before a merge', async () => {
    grant('github', 'auto_write', { allowedRepos: ['owner/a'] })
    const comment = (repo: string) => call('github_comment', { repo, number: 3, body: 'Done' })
    expect(resultOf(await comment('owner/a')).isError).toBeUndefined()
    expect(run.mock.calls[0][0]).toMatchObject({
      targetRepo: 'owner/a',
      params: { repo: 'id:owner/a', prRepo: { owner: 'owner', repo: 'a' }, number: 3, body: 'Done' }
    })
    expect(resultOf(await comment('owner/b')).content[0].text).toContain('may not write to owner/b')
    expect(resultOf(await comment('elsewhere/c')).content[0].text).toContain(
      "isn't open in Knotport"
    )
    waitingId(await call('github_merge_pr', { repo: 'owner/a', prNumber: 3 }))
    expect(run).toHaveBeenCalledOnce()
  })

  it('uses only the accounts it was given', async () => {
    grant('gmail', 'read', { accounts: ['work@example.com'] })
    await call('gmail_search', { query: 'x' })
    expect(run.mock.calls[0][0].params).toEqual({ query: 'x', account: 'work@example.com' })
    const other = resultOf(await call('gmail_search', { query: 'x', account: 'owner@example.com' }))
    expect(other.content[0].text).toContain('may not use this Gmail account')
  })

  it("names a Linear workspace the way Linear's methods do", async () => {
    grant('linear', 'auto_write')
    await call('linear_comment', { input: 'ENG-1', body: 'Hi' })
    expect(run.mock.calls[0][0]).toMatchObject({
      accountId: 'acme',
      params: { workspaceId: 'ws-acme' }
    })
  })

  it('signs what it says inside Knotport', async () => {
    grant('knotport_chat', 'auto_write')
    await call('knotport_chat_send', { id: 'chat-1', text: 'Hello' })
    expect(run.mock.calls[0][0].params.text).toBe('Hello\n\n(Sent by Claude Code through Knotport)')
  })

  it('says what the connection may do', async () => {
    const answer = resultOf(await call('knotport_whoami'))
    expect(answer.structuredContent).toMatchObject({ connection: 'Claude Code' })
    expect(answer.content[0].text).toContain('the owner approves each write')
  })
})

describe('credentials', () => {
  it.each(TOKEN_SAMPLES)('never hands on %#', async (secret) => {
    run.mockResolvedValue({
      accessToken: secret,
      nested: [{ note: `use ${secret} now` }],
      header: `Bearer ${secret}`,
      [secret]: 1
    })
    expect(JSON.stringify(await call('gmail_search', { query: 'x' }))).not.toContain(secret)
    run.mockRejectedValue(new Error(`401 for ${secret}`))
    expect(JSON.stringify(await call('gmail_search', { query: 'x' }))).not.toContain(secret)
    callAsOwner.mockResolvedValue({ note: secret })
    const id = waitingId(await call('gmail_send', { to: ['a@example.com'] }))
    await context.approvalQueue.approveWriteRequest({ requestId: id, caller: OWNER })
    expect(
      JSON.stringify(await hub.approvalStatus({ clientToken: token, approvalId: id }))
    ).not.toContain(secret)
  })

  it('cuts an answer that is too large and says so', async () => {
    run.mockResolvedValue({ text: 'é'.repeat(200_000) })
    const answer = resultOf(await call('gmail_read', { ref: 'gmail:msg:1' }))
    expect(answer.structuredContent).toBeUndefined()
    expect(answer.content.at(-1)?.text).toContain('Knotport cut this answer')
  })
})
