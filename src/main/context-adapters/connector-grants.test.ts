import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../shared/bots/chief-of-staff-policy'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import {
  ConnectorGrantRefusal,
  externalClientPrincipalKey,
  toPermissionRecord
} from './connector-grant-store'
import {
  botGoogleGrantAccess,
  botHostMcpGrantAccess,
  presetReadGrants,
  recordBotGrantEdit,
  seedBotGrants,
  withGrantFields,
  type GrantBot
} from './connector-grants'
import { forgetBotGrants, grantsOfBot, installConnectorGrantBots } from './connector-policy-store'
import { ContextIndexDb } from './context-index-db'
import {
  _resetLiveConnectorPolicyTestFallbackForTests,
  evaluateLiveConnectorPermission,
  hasExplicitBotConnectorPermission
} from './live-connector-policy-gate'

const chiefOfStaff = DEFAULT_CHIEF_OF_STAFF_CONFIG
let indexDb: ContextIndexDb

beforeEach(() => {
  indexDb = new ContextIndexDb(':memory:')
})
afterEach(() => {
  indexDb.close()
  _resetLiveConnectorPolicyTestFallbackForTests()
})

const modes = (botId: string) =>
  Object.fromEntries(indexDb.getBotPermissions(botId).map((row) => [row.connectorId, row.mode]))

function decide(
  bot: GrantBot,
  connector: string,
  operation: 'read' | 'write',
  more: Partial<Parameters<typeof evaluateLiveConnectorPermission>[0]> = {}
) {
  return evaluateLiveConnectorPermission({
    botId: bot.id,
    bot,
    connector,
    operation,
    actionKind: `${connector}.${operation}`,
    actsFor: 'owner',
    contextRuntime: { indexDb },
    ...more
  })
}

describe('moving bots onto the one grant table', () => {
  it('opens a table from before the new columns and keeps its rows as the owner’s', () => {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-grants-'))
    try {
      const path = join(dir, 'context.sqlite')
      const old = new SyncDatabase(path)
      old.exec(`CREATE TABLE bot_connector_permissions (
        bot_id TEXT NOT NULL, connector_id TEXT NOT NULL, mode TEXT NOT NULL,
        updated_at INTEGER NOT NULL, PRIMARY KEY (bot_id, connector_id))`)
      old.exec("INSERT INTO bot_connector_permissions VALUES ('scout', 'github', 'read', 7)")
      old.close()
      for (let opened = 0; opened < 2; opened += 1) {
        const db = new ContextIndexDb(path)
        seedBotGrants(db.grants, { id: 'scout' })
        expect(db.grants.find('scout', 'github')).toMatchObject({
          principalType: 'bot',
          mode: 'read',
          origin: 'explicit',
          updatedAt: 7
        })
        expect(db.grants.find('scout', 'linear')).toMatchObject({ origin: 'baseline' })
        db.close()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('writes what a bot could already do once, and never over a later choice', () => {
    const bot: GrantBot = { id: 'scout', google: true, googleAccounts: ['Me@Acme.dev'] }
    indexDb.setBotPermission('scout', 'gmail', 'read')
    expect(seedBotGrants(indexDb.grants, bot)).toBe(true)
    expect(modes('scout')).toEqual({
      github: 'auto_write',
      linear: 'auto_write',
      slack: 'auto_write',
      network: 'auto_write',
      gmail: 'read',
      google_calendar: 'auto_write',
      google_drive: 'auto_write'
    })
    indexDb.setBotPermission('scout', 'linear', 'off')
    const before = indexDb.getBotPermissions('scout')
    expect(seedBotGrants(indexDb.grants, bot)).toBe(false)
    expect(indexDb.getBotPermissions('scout')).toEqual(before)
    expect(withGrantFields(indexDb.grants, bot)).toBe(bot)
  })

  it('lets Off win where the two old Google switches disagreed', () => {
    indexDb.setBotPermission('scout', 'gmail', 'auto_write')
    const bot: GrantBot = { id: 'scout', google: false }
    expect(decide(bot, 'gmail', 'read', { accountId: 'me@acme.dev' })).toMatchObject({
      reason: 'connector_off'
    })
  })

  it('keeps a Superagent reading by default without showing Google as turned on', () => {
    const bot: GrantBot = { id: 'chief', chiefOfStaff }
    presetReadGrants(indexDb.grants, 'chief', ['gmail', 'github'])
    expect(decide(bot, 'gmail', 'read')).toMatchObject({ allowed: true })
    expect(decide(bot, 'github', 'write')).toMatchObject({ reason: 'write_forbidden' })
    expect(withGrantFields(indexDb.grants, bot)).toBe(bot)

    // A preset saved before origins existed reads as the owner's until the bot is moved over.
    const older: GrantBot = { id: 'older', chiefOfStaff }
    indexDb.setBotPermission('older', 'gmail', 'read')
    seedBotGrants(indexDb.grants, older)
    expect(indexDb.grants.find('older', 'gmail')?.origin).toBe('preset')
  })

  it('grants a bot this host doesn’t know nothing', () => {
    expect(
      evaluateLiveConnectorPermission({
        botId: 'stranger',
        connector: 'github',
        operation: 'read',
        actionKind: 'github.listPRs',
        actsFor: 'owner',
        contextRuntime: { indexDb }
      })
    ).toMatchObject({ reason: 'connector_off' })
  })
})

describe('what a baseline grant covers', () => {
  const bot: GrantBot = { id: 'scout' }
  const repo = { targetRepo: 'acme/app' }
  const replay = { method: 'github.mergePR', params: { repo: 'acme/app', prNumber: 1 } }

  it('writes anywhere the owner can, but still asks for merges and tainted turns', () => {
    expect(decide(bot, 'github', 'write', repo)).toMatchObject({ allowed: true })
    expect(
      decide(bot, 'github', 'write', { ...repo, replay, actionKind: 'github.mergePR' })
    ).toMatchObject({ decision: 'requires_approval' })
    expect(decide(bot, 'linear', 'write', { replay, tainted: true })).toMatchObject({
      decision: 'requires_approval'
    })
    expect(decide(bot, 'linear', 'read', { actsFor: 'non_owner' })).toMatchObject({
      reason: 'non_owner_denied'
    })
    expect(hasExplicitBotConnectorPermission(bot, 'github', { indexDb })).toBe(false)
  })

  it('drops its reach to every repository once the owner picks a mode', () => {
    decide(bot, 'github', 'read')
    indexDb.setBotPermission('scout', 'github', 'read')
    expect(() => indexDb.setBotPermission('scout', 'github', 'auto_write')).toThrow(
      'needs a repository allowlist'
    )
    expect(decide(bot, 'github', 'write', repo)).toMatchObject({ reason: 'write_forbidden' })
    expect(hasExplicitBotConnectorPermission(bot, 'github', { indexDb })).toBe(true)
  })
})

describe('an emptied repository list', () => {
  it('lifts the limit on a grant that asks, and never leaves Auto write without one', () => {
    const { grants } = indexDb
    grants.setOwnerMode('scout', 'github', 'auto_write', { allowedRepos: ['owner/repo'] })
    expect(() =>
      grants.setOwnerMode('scout', 'github', 'auto_write', { allowedRepos: [] })
    ).toThrow(ConnectorGrantRefusal)
    expect(grants.find('scout', 'github')?.allowedRepos).toEqual(['owner/repo'])

    grants.setOwnerMode('scout', 'github', 'ask_on_write', { allowedRepos: [] })
    expect(grants.find('scout', 'github')?.allowedRepos).toBeUndefined()
    expect(decide({ id: 'scout' }, 'github', 'read').allowed).toBe(true)
    expect(
      decide({ id: 'scout' }, 'github', 'write', {
        targetRepo: 'owner/other',
        replay: { method: 'github.comment', params: { repo: 'owner/other', number: 1 } }
      })
    ).toMatchObject({
      decision: 'requires_approval'
    })
  })
})

describe('the owner’s Google and MCP switches', () => {
  it('restores each connector’s mode when Google comes back on', () => {
    const on: GrantBot = { id: 'scout', google: true }
    const off: GrantBot = { id: 'scout', google: false }
    seedBotGrants(indexDb.grants, on)
    indexDb.setBotPermission('scout', 'gmail', 'read')
    recordBotGrantEdit(indexDb.grants, on, off)
    expect(botGoogleGrantAccess(indexDb.grants, 'scout')).toEqual({ kind: 'off' })
    expect(withGrantFields(indexDb.grants, on).google).toBe(false)

    const some: GrantBot = { ...on, googleAccounts: ['Me@Acme.dev'] }
    recordBotGrantEdit(indexDb.grants, off, some)
    expect(modes('scout')).toMatchObject({ gmail: 'read', google_calendar: 'auto_write' })
    expect(decide(some, 'gmail', 'read', { accountId: 'me@acme.dev' }).allowed).toBe(true)
    for (const accountId of ['other@acme.dev', undefined]) {
      expect(decide(some, 'gmail', 'read', { accountId })).toMatchObject({
        reason: 'account_not_allowed'
      })
    }
  })

  it('shows older clients a change made on the table', () => {
    const bot: GrantBot = { id: 'scout' }
    seedBotGrants(indexDb.grants, bot)
    indexDb.setBotPermission('scout', 'gmail', 'read')
    expect(withGrantFields(indexDb.grants, bot)).toEqual({ id: 'scout', google: true })
  })

  it('narrows host MCP servers to the ones named', () => {
    const none: GrantBot = { id: 'scout' }
    const some: GrantBot = { id: 'scout', allowedMcpServers: ['linear'] }
    recordBotGrantEdit(indexDb.grants, none, some)
    expect(botHostMcpGrantAccess(indexDb.grants, 'scout')).toEqual({
      kind: 'some',
      servers: ['linear']
    })
    recordBotGrantEdit(indexDb.grants, some, none)
    expect(botHostMcpGrantAccess(indexDb.grants, 'scout')).toEqual({ kind: 'off' })
  })
})

describe('the table as every reader reaches it', () => {
  it('moves a bot over on first read, tells its record, and forgets it when deleted', () => {
    const bot: GrantBot = { id: 'scout', google: true }
    const refresh = vi.fn()
    installConnectorGrantBots({
      find: (id) => (id === bot.id ? bot : undefined),
      list: () => [bot],
      refresh
    })
    const store = grantsOfBot('scout')
    expect(botGoogleGrantAccess(store, 'scout')).toEqual({ kind: 'all' })
    // Its record says it takes the host's MCP servers, which it now does.
    expect(refresh).toHaveBeenCalledExactlyOnceWith('scout')

    forgetBotGrants('scout')
    expect(store.list('scout')).toEqual([])
    expect(store.isSeeded('scout')).toBe(false)
  })

  it('honours an Off an older Knotport wrote to the record alone', () => {
    const on: GrantBot = { id: 'scout', google: true, hostMcpServers: true }
    seedBotGrants(indexDb.grants, on)
    const store = grantsOfBot({ id: 'scout', google: false }, { indexDb })
    expect(botGoogleGrantAccess(store, 'scout')).toEqual({ kind: 'off' })
    expect(botHostMcpGrantAccess(store, 'scout')).toEqual({ kind: 'off' })
  })

  it('keeps an external client apart from a bot, and its private scope off the wire', () => {
    const client = externalClientPrincipalKey('scout')
    indexDb.grants.put(client, 'linear', { mode: 'read', principalType: 'external_client' })
    expect(indexDb.grants.list('scout')).toEqual([])
    const folder = { id: 'f', name: 'Notes', path: '/private/notes', pin: '1:2:3:4' }
    const grant = indexDb.grants.put('scout', 'selected-folders', {
      mode: 'read',
      scope: { folders: [folder] }
    })
    expect(JSON.stringify(toPermissionRecord(grant))).not.toContain('/private')
  })
})
