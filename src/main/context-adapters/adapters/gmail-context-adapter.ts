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
import { ConnectorCredentials, ConnectorHttpError } from '../connector-credentials'
import type { ContextVault } from '../context-vault'
import type { HostCredentials } from '../host-credential-resolver'
import {
  extractGmailMessageId,
  GmailHistoryPayloadSchema,
  GmailMessageListPayloadSchema,
  GmailMessagePayloadSchema,
  GmailProfilePayloadSchema,
  normalizeGmailMessage
} from './gmail-message-normalizer'
import { executeGmailWriteAction, GMAIL_API_BASE } from './gmail-write-actions'

const DEFAULT_INITIAL_SYNC_LIMIT = 25

export type GmailHttpResponse = {
  status: number
  json(): Promise<unknown>
}

export type GmailHttpClient = {
  request(params: {
    method: 'GET' | 'POST'
    url: string
    accessToken: string
    body?: Record<string, unknown>
  }): Promise<GmailHttpResponse>
}

export type GmailContextAdapterOptions = {
  vault: ContextVault
  /** The computer's own sign-ins; without them every account is the vault's. */
  host?: HostCredentials
  httpClient?: GmailHttpClient
}

const defaultGmailHttpClient: GmailHttpClient = {
  async request({ method, url, accessToken, body }) {
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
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

export class GmailContextAdapter implements ContextAdapter {
  readonly id = 'gmail' as const
  readonly displayName = 'Gmail'
  readonly capabilities: ContextConnectorCapabilities = {
    canRead: true,
    canWrite: true,
    supportsIncrementalSync: true
  }

  private readonly vault: ContextVault
  private readonly credentials: ConnectorCredentials
  private readonly httpClient: GmailHttpClient

  constructor(options: GmailContextAdapterOptions) {
    this.vault = options.vault
    this.credentials = new ConnectorCredentials(
      this.id,
      this.displayName,
      options.vault,
      options.host
    )
    this.httpClient = options.httpClient ?? defaultGmailHttpClient
  }

  /** Keeps a token the owner typed for an account this computer isn't signed in to. */
  async connect(params: Record<string, unknown>): Promise<ContextAdapterStatus> {
    const accountId = String(params.accountId ?? '').trim()
    const accessToken = String(params.accessToken ?? '').trim()
    const refreshToken = typeof params.refreshToken === 'string' ? params.refreshToken.trim() : null
    if (!accountId || !accessToken) {
      throw new Error('Gmail connect requires accountId and accessToken')
    }
    const now = Date.now()
    const accountLabel =
      typeof params.accountLabel === 'string' && params.accountLabel.trim().length > 0
        ? params.accountLabel.trim()
        : accountId
    const grantedScopes = Array.isArray(params.grantedScopes)
      ? params.grantedScopes.filter((s): s is string => typeof s === 'string')
      : ['https://www.googleapis.com/auth/gmail.modify']

    await this.vault.saveCredential({
      connectorId: 'gmail',
      accountId,
      accountLabel,
      accessToken,
      refreshToken,
      grantedScopes,
      status: 'connected',
      metadata: {},
      connectedAt: now,
      updatedAt: now
    })
    return {
      connectorId: 'gmail',
      accountId,
      accountLabel,
      status: 'connected'
    }
  }

  async disconnect(accountId: string): Promise<void> {
    await this.vault.removeCredential('gmail', accountId)
  }

  async status(accountId?: string): Promise<readonly ContextAdapterStatus[]> {
    return this.credentials.accounts(accountId)
  }

  async syncIncremental(accountId: string, cursor: string | null): Promise<ContextSyncResult> {
    return this.credentials.withToken(accountId, (accessToken) =>
      this.syncIncrementalWith(accessToken, accountId, cursor)
    )
  }

  private async syncIncrementalWith(
    accessToken: string,
    accountId: string,
    cursor: string | null
  ): Promise<ContextSyncResult> {
    if (cursor === null) {
      const profile = await this.getJson(
        `${GMAIL_API_BASE}/profile`,
        accessToken,
        GmailProfilePayloadSchema
      )
      const list = await this.getJson(
        `${GMAIL_API_BASE}/messages?maxResults=${DEFAULT_INITIAL_SYNC_LIMIT}`,
        accessToken,
        GmailMessageListPayloadSchema
      )
      const items = await this.fetchMessages(
        accountId,
        accessToken,
        (list.messages ?? []).map((m) => m.id)
      )
      return {
        items,
        deletedIds: [],
        nextCursor: profile.historyId,
        hasMore: Boolean(list.nextPageToken)
      }
    }

    const historyUrl = new URL(`${GMAIL_API_BASE}/history`)
    historyUrl.searchParams.set('startHistoryId', cursor)
    historyUrl.searchParams.append('historyTypes', 'messageAdded')
    historyUrl.searchParams.append('historyTypes', 'messageDeleted')

    const response = await this.httpClient.request({
      method: 'GET',
      url: historyUrl.toString(),
      accessToken
    })

    if (response.status === 404) {
      const profile = await this.getJson(
        `${GMAIL_API_BASE}/profile`,
        accessToken,
        GmailProfilePayloadSchema
      )
      return { items: [], deletedIds: [], nextCursor: profile.historyId, hasMore: false }
    }

    if (response.status < 200 || response.status >= 300) {
      throw new ConnectorHttpError(
        `Gmail history sync failed with HTTP ${response.status}`,
        response.status
      )
    }

    const historyPayload = GmailHistoryPayloadSchema.parse(await response.json())
    const addedIds = new Set<string>()
    const deletedIds = new Set<string>()
    for (const record of historyPayload.history ?? []) {
      for (const added of record.messagesAdded ?? []) {
        addedIds.add(added.message.id)
      }
      for (const deleted of record.messagesDeleted ?? []) {
        deletedIds.add(`gmail:${accountId}:${deleted.message.id}`)
      }
    }

    const items = await this.fetchMessages(accountId, accessToken, [...addedIds])
    return {
      items,
      deletedIds: [...deletedIds],
      nextCursor: historyPayload.historyId,
      hasMore: Boolean(historyPayload.nextPageToken)
    }
  }

  async search(accountId: string, query: ContextQuery): Promise<readonly ContextItem[]> {
    return this.credentials.withToken(accountId, (accessToken) =>
      this.searchWith(accessToken, accountId, query)
    )
  }

  private async searchWith(
    accessToken: string,
    accountId: string,
    query: ContextQuery
  ): Promise<readonly ContextItem[]> {
    const url = new URL(`${GMAIL_API_BASE}/messages`)
    if (query.query.trim().length > 0) {
      url.searchParams.set('q', query.query.trim())
    }
    url.searchParams.set('maxResults', String(query.limit ?? 20))
    const list = await this.getJson(url.toString(), accessToken, GmailMessageListPayloadSchema)
    return this.fetchMessages(
      accountId,
      accessToken,
      (list.messages ?? []).map((m) => m.id)
    )
  }

  async getItem(accountId: string, itemId: string): Promise<ContextItem | null> {
    return this.credentials.withToken(accountId, (accessToken) =>
      this.getItemWith(accessToken, accountId, itemId)
    )
  }

  private async getItemWith(
    accessToken: string,
    accountId: string,
    itemId: string
  ): Promise<ContextItem | null> {
    const messageId = extractGmailMessageId(itemId)
    const response = await this.httpClient.request({
      method: 'GET',
      url: `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}?format=full`,
      accessToken
    })
    if (response.status === 404) {
      return null
    }
    if (response.status < 200 || response.status >= 300) {
      throw new ConnectorHttpError(
        `Gmail message fetch failed with HTTP ${response.status}`,
        response.status
      )
    }
    const payload = GmailMessagePayloadSchema.parse(await response.json())
    return normalizeGmailMessage(accountId, payload)
  }

  async executeWrite(accountId: string, action: ContextWriteAction): Promise<ContextWriteResult> {
    return this.credentials.withToken(accountId, (accessToken) =>
      executeGmailWriteAction({
        accountId,
        accessToken,
        action,
        postJson: (url, token, body, schema) => this.postJson(url, token, body, schema)
      })
    )
  }

  private async fetchMessages(
    accountId: string,
    accessToken: string,
    messageIds: readonly string[]
  ): Promise<ContextItem[]> {
    const items: ContextItem[] = []
    for (const id of messageIds) {
      const payload = await this.getJson(
        `${GMAIL_API_BASE}/messages/${encodeURIComponent(id)}?format=full`,
        accessToken,
        GmailMessagePayloadSchema
      )
      items.push(normalizeGmailMessage(accountId, payload))
    }
    return items
  }

  private async getJson<T>(url: string, accessToken: string, schema: z.ZodType<T>): Promise<T> {
    const response = await this.httpClient.request({ method: 'GET', url, accessToken })
    if (response.status < 200 || response.status >= 300) {
      throw new ConnectorHttpError(
        `Gmail API GET failed with HTTP ${response.status}`,
        response.status
      )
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
      throw new ConnectorHttpError(
        `Gmail API POST failed with HTTP ${response.status}`,
        response.status
      )
    }
    return schema.parse(await response.json())
  }
}
