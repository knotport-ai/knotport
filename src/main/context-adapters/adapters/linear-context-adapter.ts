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
  ContextWriteResult
} from '../context-adapter'
import type { ContextVault } from '../context-vault'
import {
  LinearIssuesSyncResponseSchema,
  normalizeLinearIssueAndComments
} from './linear-item-normalizer'
import { executeLinearWriteAction } from './linear-write-actions'

export const LINEAR_GRAPHQL_ENDPOINT = 'https://api.linear.app/graphql'
const DEFAULT_SYNC_LIMIT = 30

const SYNC_ISSUES_QUERY = `
  query SyncIssues($first: Int!, $since: DateTimeOrDuration) {
    issues(first: $first, filter: { updatedAt: { gt: $since } }) {
      nodes {
        id
        identifier
        title
        description
        url
        priority
        createdAt
        updatedAt
        state { name }
        team { id key name }
        assignee { name email }
        creator { name email }
        comments {
          nodes {
            id
            body
            url
            createdAt
            updatedAt
            user { name email }
          }
        }
      }
      pageInfo { hasNextPage }
    }
  }
`

export type LinearHttpResponse = {
  status: number
  json(): Promise<unknown>
}

export type LinearHttpClient = {
  graphql(params: {
    url: string
    accessToken: string
    query: string
    variables: Record<string, unknown>
  }): Promise<LinearHttpResponse>
}

export type LinearContextAdapterOptions = {
  vault: ContextVault
  httpClient?: LinearHttpClient
}

const defaultLinearHttpClient: LinearHttpClient = {
  async graphql({ url, accessToken, query, variables }) {
    const authHeader = accessToken.startsWith('lin_api_') ? accessToken : `Bearer ${accessToken}`
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ query, variables })
    })
    return {
      status: response.status,
      json: () => response.json()
    }
  }
}

export class LinearContextAdapter implements ContextAdapter {
  readonly id = 'linear' as const
  readonly displayName = 'Linear'
  readonly capabilities: ContextConnectorCapabilities = {
    canRead: true,
    canWrite: true,
    supportsIncrementalSync: true
  }

  private readonly vault: ContextVault
  private readonly httpClient: LinearHttpClient

  constructor(options: LinearContextAdapterOptions) {
    this.vault = options.vault
    this.httpClient = options.httpClient ?? defaultLinearHttpClient
  }

  async connect(params: Record<string, unknown>): Promise<ContextAdapterStatus> {
    const accountId = String(params.accountId ?? '').trim()
    const accessToken = String(params.accessToken ?? '').trim()
    if (!accountId || !accessToken) {
      throw new Error('Linear connect requires accountId and accessToken')
    }
    const now = Date.now()
    const accountLabel =
      typeof params.accountLabel === 'string' && params.accountLabel.trim().length > 0
        ? params.accountLabel.trim()
        : accountId
    const grantedScopes = Array.isArray(params.grantedScopes)
      ? params.grantedScopes.filter((s): s is string => typeof s === 'string')
      : ['read', 'write']

    await this.vault.saveCredential({
      connectorId: 'linear',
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
      connectorId: 'linear',
      accountId,
      accountLabel,
      status: 'connected'
    }
  }

  async disconnect(accountId: string): Promise<void> {
    await this.vault.removeCredential('linear', accountId)
  }

  async status(accountId?: string): Promise<readonly ContextAdapterStatus[]> {
    const accounts = await this.vault.listAccountsForConnector('linear')
    const filtered = accountId
      ? accounts.filter((account) => account.accountId === accountId)
      : accounts
    return filtered.map((account) => ({
      connectorId: 'linear',
      accountId: account.accountId,
      accountLabel: account.accountLabel,
      status: account.status
    }))
  }

  async syncIncremental(accountId: string, cursor: string | null): Promise<ContextSyncResult> {
    const accessToken = await this.requireAccessToken(accountId)
    const response = await this.postGraphql(
      accessToken,
      SYNC_ISSUES_QUERY,
      { first: DEFAULT_SYNC_LIMIT, ...(cursor ? { since: cursor } : {}) },
      LinearIssuesSyncResponseSchema
    )
    const nodes = response.data?.issues.nodes ?? []
    const items: ContextItem[] = nodes.flatMap((issue) =>
      normalizeLinearIssueAndComments(accountId, issue)
    )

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
      hasMore: Boolean(response.data?.issues.pageInfo?.hasNextPage)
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

  async executeWrite(accountId: string, action: ContextWriteAction): Promise<ContextWriteResult> {
    const accessToken = await this.requireAccessToken(accountId)
    return executeLinearWriteAction({
      accountId,
      accessToken,
      action,
      postGraphql: (token, query, variables, schema) =>
        this.postGraphql(token, query, variables, schema)
    })
  }

  private async requireAccessToken(accountId: string): Promise<string> {
    const credential = await this.vault.getCredential('linear', accountId)
    if (!credential?.accessToken) {
      throw new Error(`Linear account "${accountId}" is not connected`)
    }
    return credential.accessToken
  }

  private async postGraphql<T extends { errors?: { message: string }[] }>(
    accessToken: string,
    query: string,
    variables: Record<string, unknown>,
    schema: z.ZodType<T>
  ): Promise<T> {
    const response = await this.httpClient.graphql({
      url: LINEAR_GRAPHQL_ENDPOINT,
      accessToken,
      query,
      variables
    })
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Linear GraphQL request failed with HTTP ${response.status}`)
    }
    const parsed = schema.parse(await response.json())
    if (parsed.errors && parsed.errors.length > 0) {
      throw new Error(`Linear GraphQL error: ${parsed.errors[0].message}`)
    }
    return parsed
  }
}
