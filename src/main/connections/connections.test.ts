import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { BotOwnTool } from '../../shared/bot-tools'
import { mcpServerSafeDetail } from '../../shared/connections/mcp-server-safe-detail'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import { ContextIndexDb } from '../context-adapters/context-index-db'
import { accountUsage } from './account-usage'
import { botIdentities } from './bot-identities'
import { hostCopyOf, reachAfter } from './discovered-mcp-servers'

let db: ContextIndexDb
beforeEach(() => {
  db = new ContextIndexDb(':memory:')
})
afterEach(() => db.close())

describe('who uses each account', () => {
  const usage = (yieldedTo?: string) => {
    const client =
      db.externalClients.list()[0] ??
      db.externalClients.create({ agent: 'claude', label: 'Claude Code', transport: 'stdio' })
        .client
    return {
      client,
      accounts: accountUsage({
        accounts: [
          { connectorId: 'gmail', accountId: 'owner@example.com' },
          { connectorId: 'gmail', accountId: 'work@example.com' },
          { connectorId: 'github', accountId: 'octo' },
          { connectorId: 'timneh', accountId: 'local' }
        ],
        bots: [
          { id: 'inbox', name: 'Inbox Bot' },
          { id: 'quiet', name: 'Quiet Bot' }
        ],
        grantsOfBot: () => db.grants,
        clients: [
          {
            client,
            yields: yieldedTo
              ? { github: { to: { kind: 'local-mcp', name: yieldedTo }, managed: false } }
              : {}
          }
        ],
        grants: db.grants
      })
    }
  }

  it('lists bots then agents, with what each may do and who chose it', () => {
    db.grants.put('inbox', 'github', {
      mode: 'auto_write',
      allowedRepos: ['owner/repo']
    })
    const { client } = usage()
    db.grants.put(externalClientPrincipalKey(client.id), 'github', {
      mode: 'ask_on_write',
      principalType: 'external_client',
      origin: 'baseline'
    })
    const github = usage('github').accounts.find(({ connectorId }) => connectorId === 'github')
    expect(github?.principals).toEqual([
      {
        id: 'inbox',
        type: 'bot',
        label: 'Inbox Bot',
        mode: 'auto_write',
        isDefault: false,
        allowedRepos: ['owner/repo']
      },
      { id: 'quiet', type: 'bot', label: 'Quiet Bot', mode: 'off', isDefault: false },
      {
        id: client.id,
        type: 'external_client',
        label: 'Claude Code',
        agent: 'claude',
        mode: 'ask_on_write',
        isDefault: true,
        yieldedTo: 'github'
      }
    ])
  })

  it('shows a bot limited to one account only there, and agents only where they have tools', () => {
    db.grants.put('inbox', 'gmail', { mode: 'read', scope: { accounts: ['work@example.com'] } })
    const { accounts } = usage()
    const ids = (connector: string, account: string) =>
      accounts
        .find(({ connectorId, accountId }) => connectorId === connector && accountId === account)
        ?.principals.map(({ id }) => id)
    expect(ids('gmail', 'owner@example.com')).not.toContain('inbox')
    expect(ids('gmail', 'work@example.com')).toContain('inbox')
    // The same sign-in serves Calendar, whose access is its own.
    expect(ids('google_calendar', 'owner@example.com')).toContain('inbox')
    expect(ids('timneh', 'local')).toEqual(['inbox', 'quiet'])
  })

  it('keeps showing who had access to a service nobody is signed in to', () => {
    db.grants.put('inbox', 'linear', { mode: 'read' })
    const linear = usage().accounts.find(({ connectorId }) => connectorId === 'linear')
    expect(linear?.accountId).toBe('')
    expect(linear?.principals[0]).toMatchObject({ id: 'inbox', mode: 'read' })
  })

  it('calls no auto write a default: a bot that has one kept it from before', () => {
    db.grants.put('inbox', 'linear', { mode: 'auto_write', origin: 'baseline' })
    const linear = usage().accounts.find(({ connectorId }) => connectorId === 'linear')
    expect(linear?.principals[0]).toMatchObject({ mode: 'auto_write', isDefault: false })
  })

  it('lists Apple data only once something uses it', () => {
    const apple = () =>
      usage()
        .accounts.filter(({ connectorId }) => connectorId.startsWith('apple-'))
        .map(({ connectorId }) => connectorId)
    expect(apple()).toEqual([])
    db.grants.put('inbox', 'apple-calendar', { mode: 'ask_on_write' })
    expect(apple()).toEqual(['apple-calendar'])
  })
})

describe('identities of one bot', () => {
  const NONE: Pick<Bot, 'slack' | 'linear' | 'github'> = { slack: null, linear: null, github: null }
  const tool = (over: Partial<BotOwnTool>): BotOwnTool => ({
    name: 'notion',
    detail: 'https://mcp.notion.com/mcp',
    remote: false,
    ...over
  })

  it('lists sign-ins and keys Knotport holds for it, not servers that need none', () => {
    expect(botIdentities(NONE, [])).toEqual([])
    const listed = botIdentities(NONE, [
      tool({ signIn: { state: 'lost' } }),
      tool({ name: 'docs', detail: 'https://docs.example.com/mcp', remote: true }),
      tool({ name: 'local', detail: 'npx server' })
    ])
    expect(listed.map(({ key, status }) => [key, status])).toEqual([
      ['app:notion', 'needs_sign_in']
    ])
  })
})

describe('sharing', () => {
  it('shows a server without anything that could be a key', () => {
    expect(
      mcpServerSafeDetail({
        name: 'a',
        url: 'https://mcp.example.com/k/s3cret?key=s3cret',
        headers: { authorization: 'Bearer s3cret' }
      })
    ).toBe('https://mcp.example.com')
    expect(
      mcpServerSafeDetail({
        name: 'b',
        command: '/opt/example/bin/npx',
        args: ['-y', '@scope/server', '--token', 's3cret'],
        env: { KEY: 's3cret' }
      })
    ).toBe('npx @scope/server')
    expect(mcpServerSafeDetail({ name: 'c', command: 'run', args: ['s3cret'] })).toBe('run')
  })

  it("finds Knotport's copy under its own or a freed name, and no other server's", () => {
    const server = { name: 'docs', command: 'docs-mcp', args: ['--fast'] }
    expect(hostCopyOf(server, [{ ...server, name: 'docs-2' }])?.name).toBe('docs-2')
    expect(hostCopyOf(server, [{ ...server, name: 'docs-extra' }])).toBeUndefined()
    expect(hostCopyOf(server, [{ ...server, args: [] }])).toBeUndefined()
  })

  it('keeps the rest when one is taken from every server', () => {
    const all = ['a', 'b', 'c'].map((name) => ({ name, command: name, args: [] }))
    expect(reachAfter('all', 'b', false, all)).toEqual(['a', 'c'])
    expect(reachAfter(['a'], 'b', true, all)).toEqual(['a', 'b'])
  })
})
