// A refusal from the Knotport auth service, as its JSON states it.
import { cancelUnreadResponseBody } from '../../lib/unread-response-body'

export class KnotportCloudRequestError extends Error {
  // Preserve the server error discriminator so callers can distinguish business 4xx outcomes.
  constructor(
    public readonly statusCode: number,
    public readonly errorCode?: string,
    /** The body's `errorCode` beside an OAuth `error`, such as `account_deleted` under `invalid_grant`. */
    public readonly reason?: string
  ) {
    super(`knotport_cloud_request_failed_${statusCode}`)
    this.name = 'KnotportCloudRequestError'
  }
}

// Without an explicit rejection, a rotating credential may already be spent.
export function isAmbiguousCloudRequestFailure(error: unknown): boolean {
  return !(error instanceof KnotportCloudRequestError)
}

// Proxies, CDNs and gateways answer with HTML; only the auth server's JSON carries a verdict.
export async function readCloudError(
  response: Response
): Promise<{ error?: string; reason?: string }> {
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    await cancelUnreadResponseBody(response)
    return {}
  }
  const body: unknown = await response.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return {}
  }
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' ? value : undefined
  return {
    error: text('error' in body ? body.error : undefined),
    reason: text('errorCode' in body ? body.errorCode : undefined)
  }
}
