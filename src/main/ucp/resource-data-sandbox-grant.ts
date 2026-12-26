// The grant scope of a `ResourceDataSandboxProxy`: a grantee's runtime admits a call only while the
// grant is active and unexpired, for an allowed operation, with a bounded JSON object as input and
// quota left, and accepts a remote binding only for an egress host the terms allow. A 403 or 429
// from the server tears the scope down at once, so no later call leaves the machine.
import type { SandboxAuditLedger } from './resource-data-sandbox-guards'
import {
  ResourceSandboxError,
  type GrantSandboxTerms,
  type SandboxCallerContext,
  type SandboxErrorCode
} from './resource-data-sandbox-types'

/** The server's own input bounds, checked here first so a call it would refuse is not sent. */
export const GRANT_INPUT_LIMITS = { maxBytes: 64 * 1024, maxDepth: 32 } as const

export type GrantInvokeCall = { operationId: string; input: unknown }

function depthOf(value: unknown, depth: number): number {
  if (depth > GRANT_INPUT_LIMITS.maxDepth || value === null || typeof value !== 'object') {
    return depth
  }
  let deepest = depth
  for (const child of Object.values(value)) {
    deepest = Math.max(deepest, depthOf(child, depth + 1))
    if (deepest > GRANT_INPUT_LIMITS.maxDepth) {
      break
    }
  }
  return deepest
}

function hostOf(origin: string): string | null {
  try {
    const url = new URL(origin)
    return url.protocol === 'https:' ? url.hostname.toLowerCase() : null
  } catch {
    return null
  }
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export class GrantSandboxScope {
  private terms: GrantSandboxTerms
  private stopped: string | null = null

  constructor(
    terms: GrantSandboxTerms,
    private readonly audit: SandboxAuditLedger,
    private readonly now: () => Date
  ) {
    this.terms = { ...terms }
  }

  get grantId(): string {
    return this.terms.grantId
  }

  /** Why this scope admits nothing, or null while it is live. */
  stoppedReason(): string | null {
    if (this.stopped) {
      return this.stopped
    }
    if (this.terms.status !== 'active') {
      return `The grant is ${this.terms.status}.`
    }
    const expires = this.terms.expiresAt ? Date.parse(this.terms.expiresAt) : Number.NaN
    return Number.isFinite(expires) && expires <= this.now().getTime()
      ? 'The grant has expired.'
      : null
  }

  private deny(
    caller: SandboxCallerContext,
    code: SandboxErrorCode,
    message: string,
    operation: 'grant_invoke' | 'grant_binding' = 'grant_invoke'
  ): never {
    this.audit.emit({
      requesterId: caller.requesterId,
      operation,
      outcome: 'denied',
      grantId: this.terms.grantId,
      detail: message
    })
    throw new ResourceSandboxError(code, message)
  }

  /** Checks one call against the grant; returns the input as the object the server takes. */
  admit(caller: SandboxCallerContext, call: GrantInvokeCall): Record<string, unknown> {
    const stopped = this.stoppedReason()
    if (stopped) {
      this.deny(caller, 'GRANT_INACTIVE', stopped)
    }
    if (this.terms.accessMode === 'pull') {
      this.deny(caller, 'OPERATION_NOT_ALLOWED', 'This grant allows pulling files only.')
    }
    const allowed = this.terms.allowedOperations
    if (allowed.length > 0 && !allowed.includes(call.operationId)) {
      this.deny(
        caller,
        'OPERATION_NOT_ALLOWED',
        `Operation "${call.operationId}" is not in this grant (${allowed.join(', ')}).`
      )
    }
    const input = call.input
    if (!isJsonObject(input)) {
      return this.deny(caller, 'INPUT_REJECTED', 'The input must be a JSON object.')
    }
    const bytes = new TextEncoder().encode(JSON.stringify(input)).byteLength
    if (bytes > GRANT_INPUT_LIMITS.maxBytes) {
      this.deny(caller, 'INPUT_REJECTED', `The input is ${bytes} bytes; at most 65536 are allowed.`)
    }
    if (depthOf(input, 1) > GRANT_INPUT_LIMITS.maxDepth) {
      this.deny(caller, 'INPUT_REJECTED', 'The input nests deeper than 32 levels.')
    }
    if (this.terms.remainingDailyQuota === 0 || this.terms.remainingTotalQuota === 0) {
      this.deny(caller, 'QUOTA_EXHAUSTED', 'The grant has no quota left.')
    }
    this.audit.emit({
      requesterId: caller.requesterId,
      operation: 'grant_invoke',
      outcome: 'allowed',
      grantId: this.terms.grantId,
      detail: `Admitted ${call.operationId}.`
    })
    return { ...input }
  }

  /** A remote binding is accepted only for a host the terms list as allowed egress. */
  admitBinding(caller: SandboxCallerContext, audience: string): void {
    const host = hostOf(audience)
    const allowed = this.terms.allowedEgressDomains.map((domain) => domain.toLowerCase())
    if (!host || !allowed.includes(host)) {
      this.deny(
        caller,
        'EGRESS_NOT_ALLOWED',
        `The binding points at ${host ?? 'a non-HTTPS origin'}, which these terms do not allow.`,
        'grant_binding'
      )
    }
  }

  recordQuota(remaining: { daily: number | null; total: number | null }): void {
    this.terms = {
      ...this.terms,
      remainingDailyQuota: remaining.daily,
      remainingTotalQuota: remaining.total
    }
  }

  /** Stops every later call; the server's revoke, pause or expiry is final for this binding. */
  teardown(requesterId: string, reason: string): void {
    if (this.stopped) {
      return
    }
    this.stopped = reason
    this.audit.emit({
      requesterId,
      operation: 'grant_teardown',
      outcome: 'denied',
      grantId: this.terms.grantId,
      detail: reason
    })
  }
}
