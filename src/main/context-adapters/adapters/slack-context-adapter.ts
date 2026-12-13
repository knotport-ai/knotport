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
  normalizeSlackMessage,
  SlackConversationsHistoryResponseSchema,
  SlackConversationsListResponseSchema,
  SlackPostMessageResponseSchema
} from './slack-item-normalizer'

export const SLACK_API_BASE = 'https://slack.com/api'
const DEFAULT_HISTORY_LIMIT = 30

export type SlackHttpResponse = {
  status: number
  json(): Promise<unknown>
}

export type SlackHttpClient = {
  request(params: {
    method: 'GET' | 'POST'
    url: string
    accessToken: string
    body?: Record<string, unknown>
  }): Promise<SlackHttpResponse>
}

export type SlackContextAdapterOptions = {
  vault: ContextVault
  httpClient?: SlackHttpClient
}

const defaultSlackHttpClient: SlackHttpClient = {
  async request({ method, url, accessToken, body }) {
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { 'Content-Type': 'application/json; charset=utf-8' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    })
    return {
      status: response.status,
      json: () => response.json()
    }
  }
}

export class SlackContextAdapter implements ContextAdapter {
  readonly id = 'slack' as const
  readonly displayName = 'Slack'
  readonly capabilities: ContextConnectorCapabilities = {
    canRead: true,
    canWrite: true,
    supportsIncrementalSync: true
  }

  private readonly vault: ContextVault
  private readonly httpClient: SlackHttpClient

  constructor(options: SlackContextAdapterOptions) {
    this.vault = options.vault
    this.httpClient = options.httpClient ?? defaultSlackHttpClient
  }

  async connect(params: Record<string, unknown>): Promise<ContextAdapterStatus> {
    const accountId = String(params.accountId ?? '').trim()
    const accessToken = String(params.accessToken ?? '').trim()
    if (!accountId || !accessToken) {
      throw new Error('Slack connect requires accountId and accessToken')
    }
    const now = Date.now()
    const accountLabel =
      typeof params.accountLabel === 'string' && params.accountLabel.trim().length > 0
        ? params.accountLabel.trim()
        : accountId
    const grantedScopes = Array.isArray(params.grantedScopes)
      ? params.grantedScopes.filter((s): s is string => typeof s === 'string')
      : ['channels:history', 'im:history', 'chat:write']

    await this.vault.saveCredential({
      connectorId: 'slack',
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
      connectorId: 'slack',
      accountId,
      accountLabel,
      status: 'connected'
    }
  }

  async disconnect(accountId: string): Promise<void> {
    await this.vault.removeCredential('slack', accountId)
  }

  async status(accountId?: string): Promise<readonly ContextAdapterStatus[]> {
    const accounts = await this.vault.listAccountsForConnector('slack')
    const filtered = accountId
      ? accounts.filter((account) => account.accountId === accountId)
      : accounts
    return filtered.map((account) => ({
      connectorId: 'slack',
      accountId: account.accountId,
      accountLabel: account.accountLabel,
      status: account.status
    }))
  }

  async syncIncremental(accountId: string, cursor: string | null): Promise<ContextSyncResult> {
    const accessToken = await this.requireAccessToken(accountId)

    const listUrl = new URL(`${SLACK_API_BASE}/conversations.list`)
    listUrl.searchParams.set('types', 'public_channel,private_channel,im,mpim')
    listUrl.searchParams.set('limit', '50')

    const listResponse = await this.getSlackJson(
      listUrl.toString(),
      accessToken,
      SlackConversationsListResponseSchema
    )

    const items: ContextItem[] = []
    let hasMore = false
    let latestTsNum = cursor ? Number.parseFloat(cursor) : 0
    let nextCursor = cursor

    for (const channel of listResponse.channels) {
      const historyUrl = new URL(`${SLACK_API_BASE}/conversations.history`)
      historyUrl.searchParams.set('channel', channel.id)
      historyUrl.searchParams.set('limit', String(DEFAULT_HISTORY_LIMIT))
      if (cursor) {
        historyUrl.searchParams.set('oldest', cursor)
      }
      const history = await this.getSlackJson(
        historyUrl.toString(),
        accessToken,
        SlackConversationsHistoryResponseSchema
      )
      if (history.has_more) {
        hasMore = true
      }
      const isDirectMessage = Boolean(channel.is_im || channel.is_mpim)
      const label = channel.name ?? channel.user ?? channel.id

      for (const message of history.messages) {
        items.push(
          normalizeSlackMessage(accountId, { id: channel.id, label, isDirectMessage }, message)
        )
        const tsNum = Number.parseFloat(message.ts)
        if (Number.isFinite(tsNum) && tsNum > latestTsNum) {
          latestTsNum = tsNum
          nextCursor = message.ts
        }
      }
    }

    return {
      items,
      deletedIds: [],
      nextCursor,
      hasMore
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

    switch (action.action) {
      case 'post_message': {
        const channel = String(action.payload.channel ?? '').trim()
        const text = String(action.payload.text ?? '').trim()
        if (!channel || !text) {
          throw new Error('Slack post_message requires "channel" and "text"')
        }
        const res = await this.postSlackJson(
          `${SLACK_API_BASE}/chat.postMessage`,
          accessToken,
          { channel, text },
          SlackPostMessageResponseSchema
        )
        const ts = res.ts ?? String(Date.now() / 1000)
        return {
          ok: true,
          itemId: `slack:${accountId}:${res.channel ?? channel}:${ts}`,
          data: { channel: res.channel ?? channel, ts }
        }
      }

      case 'reply_thread': {
        const channel = String(action.payload.channel ?? '').trim()
        const threadTs = String(action.payload.threadTs ?? action.payload.thread_ts ?? '').trim()
        const text = String(action.payload.text ?? '').trim()
        if (!channel || !threadTs || !text) {
          throw new Error('Slack reply_thread requires "channel", "threadTs", and "text"')
        }
        const res = await this.postSlackJson(
          `${SLACK_API_BASE}/chat.postMessage`,
          accessToken,
          { channel, thread_ts: threadTs, text },
          SlackPostMessageResponseSchema
        )
        const ts = res.ts ?? String(Date.now() / 1000)
        return {
          ok: true,
          itemId: `slack:${accountId}:${res.channel ?? channel}:${ts}`,
          data: { channel: res.channel ?? channel, ts, threadTs }
        }
      }

      default:
        throw new Error(`Unsupported Slack write action: ${action.action}`)
    }
  }

  private async requireAccessToken(accountId: string): Promise<string> {
    const credential = await this.vault.getCredential('slack', accountId)
    if (!credential?.accessToken) {
      throw new Error(`Slack account "${accountId}" is not connected`)
    }
    return credential.accessToken
  }

  private async getSlackJson<T extends { ok: boolean; error?: string }>(
    url: string,
    accessToken: string,
    schema: z.ZodType<T>
  ): Promise<T> {
    const response = await this.httpClient.request({ method: 'GET', url, accessToken })
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Slack API GET failed with HTTP ${response.status}`)
    }
    const parsed = schema.parse(await response.json())
    if (!parsed.ok) {
      throw new Error(`Slack API error: ${parsed.error ?? 'unknown_error'}`)
    }
    return parsed
  }

  private async postSlackJson<T extends { ok: boolean; error?: string }>(
    url: string,
    accessToken: string,
    body: Record<string, unknown>,
    schema: z.ZodType<T>
  ): Promise<T> {
    const response = await this.httpClient.request({ method: 'POST', url, accessToken, body })
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Slack API POST failed with HTTP ${response.status}`)
    }
    const parsed = schema.parse(await response.json())
    if (!parsed.ok) {
      throw new Error(`Slack API error: ${parsed.error ?? 'unknown_error'}`)
    }
    return parsed
  }
}
