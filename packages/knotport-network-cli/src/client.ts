import { normalizeServerUrl } from './config.js'
import {
  NetworkApiError,
  type AbuseReportInput,
  type AbuseReportResponse,
  type AttestationRecord,
  type DeviceCodeRequest,
  type DeviceCodeResponse,
  type DeviceTokenIssued,
  type DeviceTokenPollResult,
  type DiscoverParams,
  type DiscoverResponse,
  type PatSummary,
  type PublishedResource,
  type PublishResourceInput,
  type ResolveResponse,
  type SnapshotUploadResult
} from './types.js'

export type NetworkClientOptions = {
  serverUrl: string
  token?: string
  fetchImpl?: typeof fetch
  userAgent?: string
}

function parseErrorPayload(
  status: number,
  body: unknown,
  fallbackMessage: string
): NetworkApiError {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>
    if (record.error && typeof record.error === 'object') {
      const errObj = record.error as Record<string, unknown>
      const code = typeof errObj.code === 'string' ? errObj.code : `HTTP_${status}`
      const message = typeof errObj.message === 'string' ? errObj.message : fallbackMessage
      return new NetworkApiError(status, code, message, errObj)
    }
    if (typeof record.error === 'string') {
      const message =
        typeof record.error_description === 'string'
          ? record.error_description
          : typeof record.message === 'string'
            ? record.message
            : fallbackMessage
      return new NetworkApiError(status, record.error, message, record)
    }
  }
  return new NetworkApiError(status, `HTTP_${status}`, fallbackMessage)
}

export class NetworkClient {
  readonly serverUrl: string
  private readonly token?: string
  private readonly fetchImpl: typeof fetch
  private readonly userAgent: string

  constructor(options: NetworkClientOptions) {
    this.serverUrl = normalizeServerUrl(options.serverUrl)
    this.token = options.token
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.userAgent = options.userAgent ?? '@knotport/network-cli/0.1.0'
  }

  private buildHeaders(
    extra: Record<string, string> = {},
    includeAuth = true
  ): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': this.userAgent,
      ...extra
    }
    if (includeAuth && this.token) {
      headers.Authorization = `Bearer ${this.token}`
    }
    return headers
  }

  private async requestJson<T>(
    method: string,
    pathname: string,
    options: {
      body?: unknown
      includeAuth?: boolean
      headers?: Record<string, string>
    } = {}
  ): Promise<T> {
    const url = `${this.serverUrl}${pathname}`
    const headers = this.buildHeaders(
      options.body !== undefined
        ? { 'Content-Type': 'application/json', ...options.headers }
        : options.headers,
      options.includeAuth ?? true
    )

    const resp = await this.fetchImpl(url, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined
    })

    if (resp.status === 204) {
      return undefined as T
    }

    const text = await resp.text()
    let parsed: unknown
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = undefined
      }
    }

    if (!resp.ok) {
      throw parseErrorPayload(
        resp.status,
        parsed,
        text || `Request failed with status ${resp.status}`
      )
    }

    return parsed as T
  }

  async startDeviceAuth(input: DeviceCodeRequest = {}): Promise<DeviceCodeResponse> {
    return this.requestJson<DeviceCodeResponse>('POST', '/v1/auth/device/code', {
      includeAuth: false,
      body: {
        client_id: input.clientId ?? 'knotport-network-cli',
        scopes: input.scopes,
        device_name: input.deviceName
      }
    })
  }

  async pollDeviceToken(deviceCode: string): Promise<DeviceTokenPollResult> {
    const url = `${this.serverUrl}/v1/auth/device/token`
    const resp = await this.fetchImpl(url, {
      method: 'POST',
      headers: this.buildHeaders({ 'Content-Type': 'application/json' }, false),
      body: JSON.stringify({
        device_code: deviceCode,
        client_id: 'knotport-network-cli',
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
      })
    })

    const text = await resp.text()
    let parsed: unknown
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = undefined
      }
    }

    if (resp.ok && parsed && typeof parsed === 'object') {
      return { status: 'issued', token: parsed as DeviceTokenIssued }
    }

    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>
      const errCode = typeof record.error === 'string' ? record.error : ''
      const desc =
        typeof record.error_description === 'string' ? record.error_description : undefined
      if (
        errCode === 'authorization_pending' ||
        errCode === 'slow_down' ||
        errCode === 'access_denied' ||
        errCode === 'expired_token' ||
        errCode === 'invalid_grant'
      ) {
        return { status: errCode, description: desc }
      }
    }

    throw parseErrorPayload(
      resp.status,
      parsed,
      text || `Device token poll failed (${resp.status})`
    )
  }

  async listTokens(): Promise<PatSummary[]> {
    const data = await this.requestJson<{ tokens: PatSummary[] }>('GET', '/v1/auth/tokens')
    return data.tokens ?? []
  }

  async revokeToken(tokenId: string): Promise<void> {
    await this.requestJson<void>('DELETE', `/v1/auth/tokens/${encodeURIComponent(tokenId)}`)
  }

  async getAttestation(): Promise<AttestationRecord | null> {
    try {
      return await this.requestJson<AttestationRecord>('GET', '/v1/network/attestation')
    } catch (err) {
      if (err instanceof NetworkApiError && err.status === 404) {
        return null
      }
      throw err
    }
  }

  async recordAttestation(termsVersion: string, accepted = true): Promise<AttestationRecord> {
    return this.requestJson<AttestationRecord>('POST', '/v1/network/attestation', {
      body: {
        terms_version: termsVersion,
        accepted
      }
    })
  }

  async discover(params: DiscoverParams = {}): Promise<DiscoverResponse> {
    const qs = new URLSearchParams()
    if (params.q) {
      qs.set('q', params.q)
    }
    if (params.kind) {
      qs.set('kind', params.kind)
    }
    if (params.capability) {
      qs.set('capability', params.capability)
    }
    if (params.tag) {
      qs.set('tag', params.tag)
    }
    if (params.category) {
      qs.set('category', params.category)
    }
    if (params.scope) {
      qs.set('scope', params.scope)
    }
    if (params.onlineOnly) {
      qs.set('online_only', 'true')
    }
    if (params.limit !== undefined) {
      qs.set('limit', String(params.limit))
    }
    if (params.offset !== undefined) {
      qs.set('offset', String(params.offset))
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return this.requestJson<DiscoverResponse>('GET', `/v1/network/discover${suffix}`)
  }

  async resolve(uri: string, unlistedToken?: string): Promise<ResolveResponse> {
    const qs = new URLSearchParams({ uri })
    if (unlistedToken) {
      qs.set('token', unlistedToken)
    }
    return this.requestJson<ResolveResponse>('GET', `/v1/network/resolve?${qs.toString()}`)
  }

  async fetchUcpProfile(url: string): Promise<Record<string, unknown>> {
    const resp = await this.fetchImpl(url, {
      method: 'GET',
      headers: this.buildHeaders({}, false)
    })
    const text = await resp.text()
    let parsed: unknown
    try {
      parsed = text ? JSON.parse(text) : undefined
    } catch {
      parsed = undefined
    }
    if (!resp.ok) {
      throw parseErrorPayload(
        resp.status,
        parsed,
        `Failed to fetch UCP profile from ${url} (${resp.status})`
      )
    }
    return (parsed as Record<string, unknown>) ?? {}
  }

  async publishResource(input: PublishResourceInput): Promise<PublishedResource> {
    return this.requestJson<PublishedResource>('POST', '/v1/network/resources', {
      body: input
    })
  }

  async uploadSnapshot(
    resourceId: string,
    content: Buffer | string,
    contentType: string
  ): Promise<SnapshotUploadResult> {
    const url = `${this.serverUrl}/v1/network/resources/${encodeURIComponent(resourceId)}/snapshot`
    const bodyBytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : content
    const resp = await this.fetchImpl(url, {
      method: 'PUT',
      headers: this.buildHeaders({ 'Content-Type': contentType }),
      body: new Uint8Array(bodyBytes)
    })
    const text = await resp.text()
    let parsed: unknown
    try {
      parsed = text ? JSON.parse(text) : undefined
    } catch {
      parsed = undefined
    }
    if (!resp.ok) {
      throw parseErrorPayload(
        resp.status,
        parsed,
        text || `Snapshot upload failed (${resp.status})`
      )
    }
    return (parsed as SnapshotUploadResult) ?? {}
  }

  async unpublishResource(resourceId: string): Promise<void> {
    await this.requestJson<void>(
      'DELETE',
      `/v1/network/resources/${encodeURIComponent(resourceId)}`
    )
  }

  async reportResource(input: AbuseReportInput): Promise<AbuseReportResponse> {
    return this.requestJson<AbuseReportResponse>('POST', '/v1/network/reports', {
      body: input
    })
  }
}
