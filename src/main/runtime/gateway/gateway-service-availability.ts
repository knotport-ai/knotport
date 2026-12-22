import { isRecord } from '../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import type { GatewayServiceAvailability } from '../../../shared/gateway/gateway-service-account'
import { connectorAccountCloudCall } from '../../connector-cloud/connector-token-mint'
import { getKnotportCloudAuthConfig } from '../../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { cancelUnreadResponseBody } from '../../lib/unread-response-body'

const TIMEOUT_MS = 8_000
const SETTLED_TTL_MS = 10 * 60_000
const UNKNOWN_TTL_MS = 30_000
const KEYS_PATH = '/.well-known/knotport-relay-keys.json'

type Options = { fetchImpl?: typeof fetch; env?: NodeJS.ProcessEnv; now?: () => number }

const answers = new Map<string, { until: number; answer: Promise<GatewayServiceAvailability> }>()

async function fetchAvailability(
  apiBaseUrl: string,
  fetchImpl: typeof fetch
): Promise<GatewayServiceAvailability> {
  try {
    const response = await fetchImpl(new URL(KEYS_PATH, apiBaseUrl), {
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    if (!response.ok) {
      await cancelUnreadResponseBody(response)
      return response.status === 404 ? 'not-available' : 'unknown'
    }
    const body: unknown = await response.json()
    if (!isRecord(body) || !Array.isArray(body.keys)) {
      return 'unknown'
    }
    return body.keys.length > 0 ? 'available' : 'not-available'
  } catch {
    return 'unknown'
  }
}

/** Whether Knotport Cloud can issue gateway tokens, by the public keys it lists for them. */
export function gatewayAvailabilityFromCloudKeys(
  apiBaseUrl: string,
  { fetchImpl = fetch, now = Date.now }: Options = {}
): Promise<GatewayServiceAvailability> {
  const saved = answers.get(apiBaseUrl)
  if (saved && saved.until > now()) {
    return saved.answer
  }
  const entry = {
    until: now() + SETTLED_TTL_MS,
    answer: fetchAvailability(apiBaseUrl, fetchImpl)
  }
  answers.set(apiBaseUrl, entry)
  void entry.answer.then((answer) => {
    if (answer === 'unknown') {
      entry.until = now() + UNKNOWN_TTL_MS
    }
  })
  return entry.answer
}

export function resetGatewayAvailabilityForTests(): void {
  answers.clear()
}

/**
 * Whether Knotport Gateway is open for this computer. The gateway itself is never contacted: until
 * the owner turns it on, only Knotport Cloud may learn that this computer asked.
 */
export async function readGatewayServiceAvailability(
  userDataPath: string,
  options: Options = {}
): Promise<GatewayServiceAvailability> {
  const auth = getKnotportCloudAuthConfig(options.env)
  if (!auth.configured) {
    return 'not-available'
  }
  try {
    const session = await connectorAccountCloudCall(
      auth.config,
      userDataPath
    )(async (_accessToken, _apiBaseUrl, { capabilities }) => capabilities.flags['relay.use'])
    if (session.status === 'ok' && session.value !== true) {
      return 'not-available'
    }
  } catch {
    // An unreadable session says nothing about the service; the key list still does.
  }
  return gatewayAvailabilityFromCloudKeys(auth.config.apiBaseUrl, options)
}
