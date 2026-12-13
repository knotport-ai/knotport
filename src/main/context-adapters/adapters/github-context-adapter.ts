import type { z } from 'zod'
import type {
  ContextConnectorCapabilities,
  ContextItem,
  ContextQuery,
  ContextWriteAction
} from '../../../shared/context-adapters/types'
import type {
  ContextAdapter,
  ContextAdapterStatus,
  ContextSyncResult,
  ContextWriteExecutionOptions,
  ContextWriteResult
} from '../context-adapter'
import type { ContextVault } from '../context-vault'
import {
  GitHubIssueListSchema,
  GitHubNotificationListSchema,
  normalizeGitHubIssue,
  normalizeGitHubNotification
} from './github-item-normalizer'
import { executeGitHubWriteAction, GITHUB_API_BASE } from './github-write-actions'

const DEFAULT_SYNC_PER_PAGE = 30

export type GitHubHttpResponse = {
  status: number
  json(): Promise<unknown>
}

export type GitHubHttpClient = {
  request(params: {
    method: 'GET' | 'POST'
    url: string
    accessToken: string
    body?: Record<string, unknown>
  }): Promise<GitHubHttpResponse>
}

export type GitHubContextAdapterOptions = {
  vault: ContextVault
  httpClient?: GitHubHttpClient
}

const defaultGitHubHttpClient: GitHubHttpClient = {
  async request({ method, url, accessToken, body }) {
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    })
    return {
      status: response.status,
      json: () => response.json()
    }
  }
}

export class GitHubContextAdapter implements ContextAdapter {
  readonly id = 'github' as const
  readonly displayName = 'GitHub'
  readonly capabilities: ContextConnectorCapabilities = {
    canRead: true,
    canWrite: true,
    supportsIncrementalSync: true
  }

  private readonly vault: ContextVault
  private readonly httpClient: GitHubHttpClient

  constructor(options: GitHubContextAdapterOptions) {
    this.vault = options.vault
    this.httpClient = options.httpClient ?? defaultGitHubHttpClient
  }

  async connect(params: Record<string, unknown>): Promise<ContextAdapterStatus> {
    const accountId = String(params.accountId ?? '').trim()
    const accessToken = String(params.accessToken ?? '').trim()
    if (!accountId || !accessToken) {
      throw new Error('GitHub connect requires accountId and accessToken')
    }
    const now = Date.now()
    const accountLabel =
      typeof params.accountLabel === 'string' && params.accountLabel.trim().length > 0
        ? params.accountLabel.trim()
        : accountId
    const grantedScopes = Array.isArray(params.grantedScopes)
      ? params.grantedScopes.filter((s): s is string => typeof s === 'string')
      : ['repo', 'notifications']

    await this.vault.saveCredential({
      connectorId: 'github',
      accountId,
      accountLabel,
      accessToken,
      refreshToken: null,
      grantedScopes,
      status: 'connected',
      metadata: {},
      connectedAt: now,
      updatedAt: now
    })
    return {
      connectorId: 'github',
      accountId,
      accountLabel,
      status: 'connected'
    }
  }

  async disconnect(accountId: string): Promise<void> {
    await this.vault.removeCredential('github', accountId)
  }

  async status(accountId?: string): Promise<readonly ContextAdapterStatus[]> {
    const accounts = await this.vault.listAccountsForConnector('github')
    const filtered = accountId
      ? accounts.filter((account) => account.accountId === accountId)
      : accounts
    return filtered.map((account) => ({
      connectorId: 'github',
      accountId: account.accountId,
      accountLabel: account.accountLabel,
      status: account.status
    }))
  }

  async syncIncremental(accountId: string, cursor: string | null): Promise<ContextSyncResult> {
    const accessToken = await this.requireAccessToken(accountId)

    const issuesUrl = new URL(`${GITHUB_API_BASE}/issues`)
    issuesUrl.searchParams.set('filter', 'all')
    issuesUrl.searchParams.set('state', 'all')
    issuesUrl.searchParams.set('sort', 'updated')
    issuesUrl.searchParams.set('direction', 'desc')
    issuesUrl.searchParams.set('per_page', String(DEFAULT_SYNC_PER_PAGE))
    if (cursor) {
      issuesUrl.searchParams.set('since', cursor)
    }

    const notificationsUrl = new URL(`${GITHUB_API_BASE}/notifications`)
    notificationsUrl.searchParams.set('all', 'true')
    notificationsUrl.searchParams.set('per_page', String(DEFAULT_SYNC_PER_PAGE))
    if (cursor) {
      notificationsUrl.searchParams.set('since', cursor)
    }

    const [issues, notifications] = await Promise.all([
      this.getJson(issuesUrl.toString(), accessToken, GitHubIssueListSchema),
      this.getJson(notificationsUrl.toString(), accessToken, GitHubNotificationListSchema)
    ])

    const items: ContextItem[] = [
      ...issues.map((issue) => normalizeGitHubIssue(accountId, issue)),
      ...notifications.map((notification) => normalizeGitHubNotification(accountId, notification))
    ]

    let latestTimestamp = cursor ? Date.parse(cursor) : 0
    let nextCursor = cursor
    for (const item of items) {
      const updatedIso =
        typeof item.metadata.updatedAtIso === 'string'
          ? item.metadata.updatedAtIso
          : new Date(item.updatedAt).toISOString()
      if (item.updatedAt >= latestTimestamp) {
        latestTimestamp = item.updatedAt
        nextCursor = updatedIso
      }
    }

    return {
      items,
      deletedIds: [],
      nextCursor,
      hasMore: issues.length >= DEFAULT_SYNC_PER_PAGE
    }
  }

  async search(accountId: string, query: ContextQuery): Promise<readonly ContextItem[]> {
    const result = await this.syncIncremental(accountId, null)
    const needle = query.query.trim().toLowerCase()
    if (!needle) {
      return result.items.slice(0, query.limit ?? 20)
    }
    return result.items
      .filter(
        (item) =>
          item.title.toLowerCase().includes(needle) || item.body.toLowerCase().includes(needle)
      )
      .slice(0, query.limit ?? 20)
  }

  async executeWrite(
    accountId: string,
    action: ContextWriteAction,
    options?: ContextWriteExecutionOptions
  ): Promise<ContextWriteResult> {
    const accessToken = await this.requireAccessToken(accountId)
    return executeGitHubWriteAction({
      accountId,
      accessToken,
      action,
      allowedRepos: options?.allowedRepos,
      requireRepoAllowlist: options?.requireRepoAllowlist,
      postJson: (url, token, body, schema) => this.postJson(url, token, body, schema)
    })
  }

  private async requireAccessToken(accountId: string): Promise<string> {
    const credential = await this.vault.getCredential('github', accountId)
    if (!credential?.accessToken) {
      throw new Error(`GitHub account "${accountId}" is not connected`)
    }
    return credential.accessToken
  }

  private async getJson<T>(url: string, accessToken: string, schema: z.ZodType<T>): Promise<T> {
    const response = await this.httpClient.request({ method: 'GET', url, accessToken })
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`GitHub API GET failed with HTTP ${response.status}`)
    }
    return schema.parse(await response.json())
  }

  private async postJson<T>(
    url: string,
    accessToken: string,
    body: Record<string, unknown>,
    schema: z.ZodType<T>
  ): Promise<T> {
    const response = await this.httpClient.request({ method: 'POST', url, accessToken, body })
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`GitHub API POST failed with HTTP ${response.status}`)
    }
    return schema.parse(await response.json())
  }
}
