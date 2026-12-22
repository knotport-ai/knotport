import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ContextAdapterRegistry } from '../context-adapter-registry'
import { ContextDispatcher } from '../context-dispatcher'
import { ContextIndexDb } from '../context-index-db'
import { ContextVault } from '../context-vault'
import { executeGitHubWriteAction } from './github-write-actions'
import { GitHubContextAdapter, type GitHubHttpClient } from './github-context-adapter'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

describe('GitHubContextAdapter', () => {
  it('syncs issues, PRs, and review notifications incrementally into SQLite FTS5', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'knotport-github-adapter-'))
    tempDirs.push(dir)
    const vault = new ContextVault({ rootDir: dir, cipher: null, allowPlaintextFallback: true })
    const db = new ContextIndexDb(':memory:')

    const calls: string[] = []
    const httpClient: GitHubHttpClient = {
      async request({ method, url }) {
        calls.push(`${method} ${url}`)
        if (url.includes('/issues') && !url.includes('since=')) {
          return {
            status: 200,
            json: async () => [
              {
                id: 101,
                number: 42,
                title: 'Fix FTS5 tokenization',
                body: 'Ensure CJK and hyphenated queries match reliably.',
                state: 'open',
                html_url: 'https://github.com/acme/knotport/issues/42',
                user: { login: 'alice' },
                assignees: [{ login: 'bob' }],
                labels: [{ name: 'bug' }],
                repository: { full_name: 'acme/knotport' },
                created_at: '2026-12-01T10:00:00Z',
                updated_at: '2026-12-02T12:00:00Z'
              },
              {
                id: 102,
                number: 43,
                title: 'Add Linear adapter',
                body: 'GraphQL incremental sync implementation.',
                state: 'open',
                html_url: 'https://github.com/acme/knotport/pull/43',
                user: { login: 'carol' },
                repository: { full_name: 'acme/knotport' },
                pull_request: { url: 'https://api.github.com/repos/acme/knotport/pulls/43' },
                created_at: '2026-12-01T11:00:00Z',
                updated_at: '2026-12-02T14:00:00Z'
              }
            ]
          }
        }
        if (url.includes('/notifications') && !url.includes('since=')) {
          return {
            status: 200,
            json: async () => [
              {
                id: 'notif-9',
                reason: 'review_requested',
                unread: true,
                updated_at: '2026-12-02T15:00:00Z',
                repository: { full_name: 'acme/knotport' },
                subject: { title: 'Add Linear adapter', type: 'PullRequest' }
              }
            ]
          }
        }
        return { status: 200, json: async () => [] }
      }
    }

    const adapter = new GitHubContextAdapter({ vault, httpClient })
    const registry = new ContextAdapterRegistry(db, vault)
    registry.register(adapter)

    await adapter.connect({ accountId: 'acme-gh', accessToken: 'ghp_test_token' })
    const initial = await registry.syncAccount('github', 'acme-gh')
    expect(initial.indexedCount).toBe(3)
    expect(initial.nextCursor).toBe('2026-12-02T15:00:00Z')

    const issueHit = db.getItem('github:acme-gh:issue:101')
    expect(issueHit?.kind).toBe('issue')
    expect(issueHit?.title).toBe('[acme/knotport#42] Fix FTS5 tokenization')

    const prHit = db.getItem('github:acme-gh:pr:102')
    expect(prHit?.kind).toBe('pull_request')

    const commentHit = db.getItem('github:acme-gh:comment:notif-9')
    expect(commentHit?.kind).toBe('comment')

    const searchHits = db.search({ query: 'tokenization', connectorIds: ['github'] })
    expect(searchHits).toHaveLength(1)
    expect(searchHits[0].item.id).toBe('github:acme-gh:issue:101')

    await registry.syncAccount('github', 'acme-gh')
    expect(calls.some((call) => call.includes('since=2026-12-02T15%3A00%3A00Z'))).toBe(true)

    db.close()
  })

  it('executes guarded write actions through ContextDispatcher', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'knotport-github-write-'))
    tempDirs.push(dir)
    const vault = new ContextVault({ rootDir: dir, cipher: null, allowPlaintextFallback: true })
    const db = new ContextIndexDb(':memory:')

    const posted: { url: string; body?: Record<string, unknown> }[] = []
    const httpClient: GitHubHttpClient = {
      async request({ url, body }) {
        posted.push({ url, body })
        if (url.endsWith('/comments')) {
          return {
            status: 201,
            json: async () => ({
              id: 501,
              html_url: 'https://github.com/acme/knotport/issues/42#issuecomment-501'
            })
          }
        }
        if (url.endsWith('/issues')) {
          return {
            status: 201,
            json: async () => ({
              id: 502,
              number: 99,
              html_url: 'https://github.com/acme/knotport/issues/99'
            })
          }
        }
        if (url.endsWith('/reviews')) {
          return {
            status: 200,
            json: async () => ({
              id: 503,
              state: 'APPROVED',
              html_url: 'https://github.com/acme/knotport/pull/43#pullrequestreview-503'
            })
          }
        }
        return { status: 404, json: async () => ({}) }
      }
    }

    const adapter = new GitHubContextAdapter({ vault, httpClient })
    const registry = new ContextAdapterRegistry(db, vault)
    registry.register(adapter)
    const dispatcher = new ContextDispatcher(db, registry)

    await adapter.connect({ accountId: 'acme-gh', accessToken: 'ghp_test_token' })

    // A stored auto_write without allowedRepos, which the owner can no longer pick, MUST be denied.
    db.grants.put('bot-1', 'github', { mode: 'auto_write' })
    const unpinnedRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      caller: { isOwner: true },
      action: {
        connectorId: 'github',
        accountId: 'acme-gh',
        action: 'comment_issue',
        payload: { owner: 'acme', repo: 'knotport', issueNumber: 42, body: 'Should be blocked' }
      }
    })
    expect(unpinnedRes).toEqual({ status: 'denied', reason: 'repo_not_allowed' })
    expect(posted).toHaveLength(0)

    // Pin the bot to Acme/Knotport (case-insensitive normalization).
    db.setBotPermission('bot-1', 'github', 'auto_write', undefined, {
      allowedRepos: ['Acme/Knotport']
    })

    // Disallowed repo MUST be denied without issuing any HTTP POST.
    const disallowedRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      caller: { isOwner: true },
      action: {
        connectorId: 'github',
        accountId: 'acme-gh',
        action: 'create_issue',
        payload: { owner: 'other-org', repo: 'secret-repo', title: 'Hijack', body: 'Nope' }
      }
    })
    expect(disallowedRes).toEqual({ status: 'denied', reason: 'repo_not_allowed' })
    expect(posted).toHaveLength(0)

    // Allowed repo writes succeed under auto_write.
    const commentRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      caller: { isOwner: true },
      action: {
        connectorId: 'github',
        accountId: 'acme-gh',
        action: 'comment_issue',
        payload: { owner: 'acme', repo: 'knotport', issueNumber: 42, body: 'Looks good!' }
      }
    })
    expect(commentRes.status).toBe('executed')

    const issueRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      caller: { isOwner: true },
      action: {
        connectorId: 'github',
        accountId: 'acme-gh',
        action: 'create_issue',
        payload: { owner: 'acme', repo: 'knotport', title: 'Track follow-up', body: 'Details' }
      }
    })
    expect(issueRes.status).toBe('executed')

    // PR APPROVE MUST always force ask_on_write confirmation even in auto_write on an allowed repo.
    const approveRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      caller: { isOwner: true },
      action: {
        connectorId: 'github',
        accountId: 'acme-gh',
        action: 'update_pr_review',
        payload: { owner: 'acme', repo: 'knotport', pullNumber: 43, event: 'APPROVE', body: 'LGTM' }
      }
    })
    expect(approveRes.status).toBe('requires_approval')
    expect(posted).toHaveLength(2)

    // Non-APPROVE PR review (COMMENT) still executes on an allowed repo in auto_write.
    const commentReviewRes = await dispatcher.contextWrite({
      botId: 'bot-1',
      caller: { isOwner: true },
      action: {
        connectorId: 'github',
        accountId: 'acme-gh',
        action: 'update_pr_review',
        payload: { owner: 'acme', repo: 'knotport', pullNumber: 43, event: 'COMMENT', body: 'Note' }
      }
    })
    expect(commentReviewRes.status).toBe('executed')
    expect(posted).toHaveLength(3)

    // Direct executeGitHubWriteAction also enforces allowedRepos as defense in depth.
    await expect(
      executeGitHubWriteAction({
        accountId: 'acme-gh',
        accessToken: 'ghp_test_token',
        action: {
          connectorId: 'github',
          action: 'comment_issue',
          payload: { owner: 'other', repo: 'repo', issueNumber: 1, body: 'hi' }
        },
        allowedRepos: ['acme/knotport'],
        postJson: async () => {
          throw new Error('postJson must not be called for disallowed repo')
        }
      })
    ).rejects.toThrow(/allowedRepos/)

    await expect(
      executeGitHubWriteAction({
        accountId: 'acme-gh',
        accessToken: 'ghp_test_token',
        action: {
          connectorId: 'github',
          action: 'comment_issue',
          payload: { owner: 'acme', repo: 'knotport', issueNumber: 1, body: 'hi' }
        },
        requireRepoAllowlist: true,
        postJson: async () => {
          throw new Error('postJson must not be called when allowlist is required but missing')
        }
      })
    ).rejects.toThrow(/non-empty allowedRepos/)

    db.close()
  })
})
