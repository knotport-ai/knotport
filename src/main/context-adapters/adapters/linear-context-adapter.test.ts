import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ContextAdapterRegistry } from '../context-adapter-registry'
import { ContextDispatcher } from '../context-dispatcher'
import { ContextIndexDb } from '../context-index-db'
import { ContextVault } from '../context-vault'
import { LinearContextAdapter, type LinearHttpClient } from './linear-context-adapter'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

describe('LinearContextAdapter', () => {
  it('syncs GraphQL issues and comments incrementally into SQLite FTS5', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'knotport-linear-adapter-'))
    tempDirs.push(dir)
    const vault = new ContextVault({ rootDir: dir, cipher: null, allowPlaintextFallback: true })
    const db = new ContextIndexDb(':memory:')

    const recordedVariables: Record<string, unknown>[] = []
    const httpClient: LinearHttpClient = {
      async graphql({ variables }) {
        recordedVariables.push(variables)
        if (!variables.since) {
          return {
            status: 200,
            json: async () => ({
              data: {
                issues: {
                  nodes: [
                    {
                      id: 'lin-issue-1',
                      identifier: 'ENG-104',
                      title: 'Implement approval queue',
                      description: 'Persist pending write approvals in SQLite.',
                      url: 'https://linear.app/acme/issue/ENG-104',
                      priority: 2,
                      createdAt: '2026-12-01T08:00:00Z',
                      updatedAt: '2026-12-03T09:00:00Z',
                      state: { name: 'In Progress' },
                      team: { id: 'team-eng', key: 'ENG', name: 'Engineering' },
                      assignee: { name: 'Alex' },
                      creator: { name: 'Sam' },
                      comments: {
                        nodes: [
                          {
                            id: 'lin-comment-1',
                            body: 'Remember to enforce owner-only approval checks.',
                            url: 'https://linear.app/acme/issue/ENG-104#comment-1',
                            createdAt: '2026-12-03T10:00:00Z',
                            updatedAt: '2026-12-03T10:30:00Z',
                            user: { name: 'Morgan' }
                          }
                        ]
                      }
                    }
                  ],
                  pageInfo: { hasNextPage: false }
                }
              }
            })
          }
        }
        return {
          status: 200,
          json: async () => ({
            data: { issues: { nodes: [], pageInfo: { hasNextPage: false } } }
          })
        }
      }
    }

    const adapter = new LinearContextAdapter({ vault, httpClient })
    const registry = new ContextAdapterRegistry(db, vault)
    registry.register(adapter)

    await adapter.connect({ accountId: 'acme-linear', accessToken: 'lin_api_test' })
    const syncResult = await registry.syncAccount('linear', 'acme-linear')
    expect(syncResult.indexedCount).toBe(2)
    expect(syncResult.nextCursor).toBe('2026-12-03T10:30:00Z')

    const issue = db.getItem('linear:acme-linear:issue:lin-issue-1')
    expect(issue?.kind).toBe('issue')
    expect(issue?.title).toBe('[ENG-104] Implement approval queue')

    const comment = db.getItem('linear:acme-linear:comment:lin-comment-1')
    expect(comment?.kind).toBe('comment')
    expect(comment?.threadId).toBe('lin-issue-1')

    await registry.syncAccount('linear', 'acme-linear')
    expect(recordedVariables[1]?.since).toBe('2026-12-03T10:30:00Z')

    db.close()
  })

  it('executes create_issue, update_issue_state, and add_comment through ContextDispatcher', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'knotport-linear-write-'))
    tempDirs.push(dir)
    const vault = new ContextVault({ rootDir: dir, cipher: null, allowPlaintextFallback: true })
    const db = new ContextIndexDb(':memory:')

    const mutations: string[] = []
    const httpClient: LinearHttpClient = {
      async graphql({ query }) {
        mutations.push(query)
        if (query.includes('issueCreate')) {
          return {
            status: 200,
            json: async () => ({
              data: {
                issueCreate: {
                  success: true,
                  issue: {
                    id: 'lin-new',
                    identifier: 'ENG-200',
                    url: 'https://linear.app/acme/issue/ENG-200'
                  }
                }
              }
            })
          }
        }
        if (query.includes('issueUpdate')) {
          return {
            status: 200,
            json: async () => ({
              data: {
                issueUpdate: {
                  success: true,
                  issue: {
                    id: 'lin-new',
                    identifier: 'ENG-200',
                    url: 'https://linear.app/acme/issue/ENG-200'
                  }
                }
              }
            })
          }
        }
        return {
          status: 200,
          json: async () => ({
            data: {
              commentCreate: {
                success: true,
                comment: { id: 'lin-c-9', url: 'https://linear.app/acme/issue/ENG-200#comment-9' }
              }
            }
          })
        }
      }
    }

    const adapter = new LinearContextAdapter({ vault, httpClient })
    const registry = new ContextAdapterRegistry(db, vault)
    registry.register(adapter)
    const dispatcher = new ContextDispatcher(db, registry)

    await adapter.connect({ accountId: 'acme-linear', accessToken: 'lin_api_test' })
    db.setBotPermission('bot-1', 'linear', 'auto_write')

    const createRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      caller: { isOwner: true },
      action: {
        connectorId: 'linear',
        accountId: 'acme-linear',
        action: 'create_issue',
        payload: { teamId: 'team-eng', title: 'Ship Phase 2', description: 'All adapters ready.' }
      }
    })
    expect(createRes.status).toBe('executed')

    const updateRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      caller: { isOwner: true },
      action: {
        connectorId: 'linear',
        accountId: 'acme-linear',
        action: 'update_issue_state',
        payload: { issueId: 'lin-new', stateId: 'state-done' }
      }
    })
    expect(updateRes.status).toBe('executed')

    const commentRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      caller: { isOwner: true },
      action: {
        connectorId: 'linear',
        accountId: 'acme-linear',
        action: 'add_comment',
        payload: { issueId: 'lin-new', body: 'Verified in CI.' }
      }
    })
    expect(commentRes.status).toBe('executed')
    expect(mutations).toHaveLength(3)

    db.close()
  })
})
