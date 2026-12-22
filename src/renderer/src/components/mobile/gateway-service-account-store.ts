import { useSyncExternalStore } from 'react'
import type {
  GatewayMoreRequest,
  GatewayServiceAccountResult
} from '../../../../shared/gateway/gateway-service-account'

/** How long one answer serves every place that shows the service before the next one asks again. */
const FRESH_MS = 60_000

type AccountEntry = {
  /** The service and account the answer belongs to; null before the first read. */
  key: string | null
  loading: boolean
  result: GatewayServiceAccountResult | null
  readAt: number
}

const EMPTY: AccountEntry = { key: null, loading: false, result: null, readAt: 0 }

let entry = EMPTY
let latest = 0
const listeners = new Set<() => void>()

function publish(next: AccountEntry): void {
  entry = next
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useGatewayServiceAccountEntry(): AccountEntry {
  return useSyncExternalStore(subscribe, () => entry)
}

/** Reads the account for `key`, unless a recent or running read already covers it. */
export function readGatewayAccount(key: string, { force = false } = {}): void {
  const same = entry.key === key
  if (!force && same && (entry.loading || Date.now() - entry.readAt < FRESH_MS)) {
    return
  }
  const id = ++latest
  publish({ key, loading: true, result: same ? entry.result : null, readAt: 0 })
  const settle = (result: GatewayServiceAccountResult): void => {
    if (id === latest) {
      publish({ key, loading: false, result, readAt: Date.now() })
    }
  }
  const read = window.api.mobile.gatewayServiceAccount
  if (!read) {
    settle({ ok: false, reason: 'not-available' })
    return
  }
  void read()
    .catch((): GatewayServiceAccountResult => ({ ok: false, reason: 'unreachable' }))
    .then(settle)
}

/** Asks again after the saved address or key changed, which the current answer knows nothing of. */
export function rereadGatewayAccount(): void {
  if (entry.key !== null) {
    readGatewayAccount(entry.key, { force: true })
  }
}

/** Shows a request the service just took, without waiting for the next read. */
export function noteGatewayMoreRequest(
  moreRequest: GatewayMoreRequest,
  canRequestMore: boolean
): void {
  if (entry.result?.ok) {
    const account = { ...entry.result.account, moreRequest, canRequestMore }
    publish({ ...entry, result: { ok: true, account } })
  }
}

export function resetGatewayAccountForTests(): void {
  latest += 1
  publish(EMPTY)
}
