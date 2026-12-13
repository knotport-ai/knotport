import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ContextAdapter } from './context-adapter'
import { ContextAdapterRegistry } from './context-adapter-registry'
import { ContextDispatcher } from './context-dispatcher'
import { ContextIndexDb } from './context-index-db'
import { ContextVault } from './context-vault'

describe('ContextDispatcher', () => {
  let db: ContextIndexDb
  let vault: ContextVault
  let registry: ContextAdapterRegistry
  let dispatcher: ContextDispatcher
  let executeWriteMock: ReturnType<typeof vi.fn<ContextAdapter['executeWrite']>>

  beforeEach(() => {
    db = new ContextIndexDb(':memory:')
    vault = new ContextVault({ cipher: null, allowPlaintextFallback: true })
    registry = new ContextAdapterRegistry(db, vault)
    executeWriteMock = vi.fn<ContextAdapter['executeWrite']>().mockResolvedValue({
      ok: true,
      itemId: 'gmail:owner@acme.dev:sent-1',
      data: { messageId: 'sent-1' }
    })

    const stubAdapter: ContextAdapter = {
      id: 'gmail',
      displayName: 'Gmail',
      capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true },
      connect: vi.fn(),
      disconnect: vi.fn(),
      status: vi.fn().mockResolvedValue([]),
      syncIncremental: vi.fn().mockResolvedValue({
        items: [],
        deletedIds: [],
        nextCursor: null,
        hasMore: false
      }),
      executeWrite: executeWriteMock
    }
    registry.register(stubAdapter)
    dispatcher = new ContextDispatcher(db, registry)

    db.upsertItems([
      {
        id: 'gmail:owner@acme.dev:1',
        connectorId: 'gmail',
        accountId: 'owner@acme.dev',
        kind: 'email',
        title: 'Board deck',
        snippet: 'Slides ready',
        body: 'Board deck slides are ready for review.',
        authors: ['alice@acme.dev'],
        participants: ['alice@acme.dev', 'owner@acme.dev'],
        timestamp: 1_700_000_000_000,
        metadata: {},
        updatedAt: 1_700_000_000_000
      }
    ])
  })

  afterEach(() => {
    db.close()
  })

  it('blocks search and write when permission mode is off', async () => {
    db.setBotPermission('bot-1', 'gmail', 'off')

    const searchRes = await dispatcher.contextSearch({
      botId: 'bot-1',
      query: { query: 'Board', connectorIds: ['gmail'] },
      caller: { isOwner: true }
    })
    expect(searchRes).toEqual({ status: 'denied', reason: 'connector_off' })

    const writeRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      action: { connectorId: 'gmail', action: 'send_email', payload: {} },
      caller: { isOwner: true }
    })
    expect(writeRes).toEqual({ status: 'denied', reason: 'connector_off' })
    expect(executeWriteMock).not.toHaveBeenCalled()
  })

  it('allows search and blocks write when permission mode is read', async () => {
    db.setBotPermission('bot-1', 'gmail', 'read')

    const searchRes = await dispatcher.contextSearch({
      botId: 'bot-1',
      query: { query: 'Board', connectorIds: ['gmail'] },
      caller: { isOwner: true }
    })
    expect(searchRes.status).toBe('ok')
    if (searchRes.status === 'ok') {
      expect(searchRes.hits).toHaveLength(1)
    }

    const writeRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      action: { connectorId: 'gmail', action: 'send_email', payload: {} },
      caller: { isOwner: true }
    })
    expect(writeRes).toEqual({ status: 'denied', reason: 'write_forbidden' })
    expect(executeWriteMock).not.toHaveBeenCalled()
  })

  it('queues an approval request on ask_on_write without executing the write', async () => {
    db.setBotPermission('bot-1', 'gmail', 'ask_on_write')

    const writeRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      action: {
        connectorId: 'gmail',
        accountId: 'owner@acme.dev',
        action: 'send_email',
        payload: { to: 'alice@acme.dev', subject: 'Re: Board deck', body: 'Looks good.' },
        summary: 'Send reply to alice@acme.dev'
      },
      caller: { isOwner: true }
    })

    expect(writeRes.status).toBe('requires_approval')
    expect(executeWriteMock).not.toHaveBeenCalled()
    const pending = db.listApprovalRequests('bot-1', 'pending')
    expect(pending).toHaveLength(1)
    expect(pending[0]?.summary).toBe('Send reply to alice@acme.dev')
  })

  it('executes write immediately on auto_write and records audit trail', async () => {
    db.setBotPermission('bot-1', 'gmail', 'auto_write')

    const writeRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      action: {
        connectorId: 'gmail',
        accountId: 'owner@acme.dev',
        action: 'send_email',
        payload: { to: 'alice@acme.dev', subject: 'Hello', body: 'Ship it.' }
      },
      caller: { isOwner: true, purpose: 'Automated status update' }
    })

    expect(writeRes.status).toBe('executed')
    expect(executeWriteMock).toHaveBeenCalledTimes(1)
    const logs = db.listAuditLogs('bot-1')
    expect(logs[0]).toMatchObject({
      botId: 'bot-1',
      connectorId: 'gmail',
      operation: 'write',
      decision: 'allow',
      purpose: 'Automated status update'
    })
  })
})
