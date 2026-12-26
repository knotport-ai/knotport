// Grant-backed runtime bindings for this computer. Each connected invoke grant gets a
// `ResourceDataSandboxProxy` scoped to it and a short-lived bearer kept only in memory and
// exchanged again shortly before it expires. A 403 from the server (revoked, paused, blocked) tears
// the binding down at once; a 429 marks the quota spent or reports when to try again.
import { randomUUID } from 'node:crypto'
import type {
  GrantInvocationReceipt,
  GrantToken,
  NetworkGrant
} from '../../shared/network/network-grant-wire'
import type { NetworkGrantClient } from './network-grant-client'
import { ResourceDataSandboxProxy, type UcpAuditRecord } from './resource-data-sandbox-proxy'
import type { UcpCloudCallAuth } from './ucp-cloud-commerce-client'
import { UcpCloudRequestError } from './ucp-cloud-client'

const TOKEN_REFRESH_MARGIN_MS = 60_000

export class GrantAccessStoppedError extends Error {
  constructor(
    readonly code: 'grant_stopped' | 'grant_quota_exhausted' | 'grant_rate_limited',
    message: string,
    readonly retryAfterSeconds: number | null = null
  ) {
    super(message)
    this.name = 'GrantAccessStoppedError'
  }
}

/** What an invocation returns to a caller: the receipt, with any remote lease held back. */
export type GrantInvocationResult = Omit<GrantInvocationReceipt, 'binding'> & {
  /** `expires_at` is null when the terms allow no egress, so the server issued no lease. */
  binding: { audience: string; transport: string; expires_at: string | null } | null
}

export type GrantRuntimeDeps = {
  grants: NetworkGrantClient
  resolveAuth: () => Promise<UcpCloudCallAuth & { accessToken: string }>
  onAudit?: (record: UcpAuditRecord) => void
  now?: () => Date
}

export class GrantRuntimeBinding {
  readonly proxy: ResourceDataSandboxProxy
  private token: GrantToken | null = null

  constructor(
    readonly grant: NetworkGrant,
    private readonly deps: GrantRuntimeDeps,
    private readonly onStopped: (grantId: string) => void
  ) {
    const terms = grant.typed_terms
    const egress = Array.isArray(terms.allowed_egress_domains)
      ? terms.allowed_egress_domains.filter((d): d is string => typeof d === 'string')
      : []
    this.proxy = new ResourceDataSandboxProxy({
      resourceId: grant.resource_id,
      maxRequestsPerMinute: grant.rate_limit_rpm ?? 60,
      ...(deps.onAudit ? { onAudit: deps.onAudit } : {}),
      ...(deps.now ? { now: deps.now } : {}),
      grant: {
        grantId: grant.id,
        status: grant.status,
        expiresAt: grant.expires_at,
        accessMode: grant.access_mode,
        allowedOperations: grant.allowed_operations,
        allowedEgressDomains: egress,
        remainingDailyQuota: grant.remaining_daily_quota,
        remainingTotalQuota: grant.remaining_total_quota
      }
    })
  }

  private get caller() {
    return { resourceId: this.grant.resource_id, requesterId: this.grant.grantee_account_id }
  }

  /** Keeps a token from `connect` so the first call needs no second exchange. */
  adoptToken(token: GrantToken): void {
    this.token = token
  }

  private async bearer(): Promise<{ baseUrl: string; accessToken: string }> {
    const auth = await this.deps.resolveAuth()
    const nowMs = (this.deps.now?.() ?? new Date()).getTime()
    if (!this.token || Date.parse(this.token.expires_at) - TOKEN_REFRESH_MARGIN_MS <= nowMs) {
      this.token = await this.deps.grants.exchangeToken(auth, this.grant.id)
    }
    return { baseUrl: auth.baseUrl, accessToken: this.token.access_token }
  }

  stop(reason: string): void {
    this.token = null
    this.proxy.grant.teardown(this.grant.grantee_account_id, reason)
    this.onStopped(this.grant.id)
  }

  async invoke(
    operationId: string,
    input: unknown,
    idempotencyKey: string = randomUUID()
  ): Promise<GrantInvocationResult> {
    const admitted = this.proxy.admitGrantInvoke(this.caller, { operationId, input })
    const send = async () =>
      this.deps.grants.invoke(
        await this.bearer(),
        this.grant.id,
        { operation_id: operationId, input: admitted },
        idempotencyKey
      )
    let receipt: GrantInvocationReceipt
    try {
      receipt = await send().catch(async (error: unknown) => {
        if (error instanceof UcpCloudRequestError && error.statusCode === 401) {
          this.token = null
          return send()
        }
        throw error
      })
    } catch (error) {
      throw this.enforce(error)
    }
    this.proxy.grant.recordQuota({
      daily: receipt.remaining_daily_quota,
      total: receipt.remaining_total_quota
    })
    // Only a leased binding may be dialled, so only that one is checked against the egress terms.
    if (receipt.binding?.lease) {
      this.proxy.grant.admitBinding(this.caller, receipt.binding.audience)
    }
    const { binding, ...rest } = receipt
    return {
      ...rest,
      binding: binding
        ? {
            audience: binding.audience,
            transport: binding.transport,
            expires_at: binding.expires_at
          }
        : null
    }
  }

  /** The server's refusal is final here: 403 tears down, 429 spends or slows the quota. */
  private enforce(error: unknown): unknown {
    if (!(error instanceof UcpCloudRequestError)) {
      return error
    }
    if (error.statusCode === 403) {
      const reason = error.serverMessage ?? 'The grant was revoked or paused.'
      this.stop(reason)
      return new GrantAccessStoppedError('grant_stopped', reason)
    }
    if (error.statusCode === 429) {
      const quota = /quota/i.test(`${error.errorCode ?? ''} ${error.serverMessage ?? ''}`)
      if (quota) {
        this.proxy.grant.recordQuota({ daily: 0, total: this.grant.remaining_total_quota })
      }
      return new GrantAccessStoppedError(
        quota ? 'grant_quota_exhausted' : 'grant_rate_limited',
        error.serverMessage ?? (quota ? 'The grant has no quota left.' : 'Too many calls.'),
        error.retryAfterSeconds
      )
    }
    return error
  }
}

/** The live bindings; nothing here is written to disk. */
export class GrantRuntimeRegistry {
  private readonly bindings = new Map<string, GrantRuntimeBinding>()

  constructor(private readonly deps: GrantRuntimeDeps) {}

  register(grant: NetworkGrant): GrantRuntimeBinding {
    this.bindings.get(grant.id)?.stop('Replaced by a newer connection.')
    const binding = new GrantRuntimeBinding(grant, this.deps, (id) => {
      if (this.bindings.get(id) === binding) {
        this.bindings.delete(id)
      }
    })
    this.bindings.set(grant.id, binding)
    return binding
  }

  get(grantId: string): GrantRuntimeBinding | null {
    return this.bindings.get(grantId) ?? null
  }

  teardown(grantId: string, reason: string): boolean {
    const binding = this.bindings.get(grantId)
    binding?.stop(reason)
    return binding !== undefined
  }

  connectedIds(): string[] {
    return [...this.bindings.keys()]
  }
}
