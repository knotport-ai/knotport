// Whether this host can reach the network at all, read from the OS's own connection state and then
// name lookups that a host-wide DNS outage fails. A reading Knotport can't take is never an outage.

import { lookup } from 'node:dns/promises'
import { withTimeout } from '../../shared/concurrency/promise-timeout-fallback'

const LOOKUP_DEADLINE_MS = 1_500

/** Names of the agents' own sign-in and API services: an outage of the whole host fails every one. */
export const AGENT_SERVICE_HOSTS: readonly string[] = [
  'oauth2.googleapis.com',
  'api.openai.com',
  'api.anthropic.com'
]

export type HostNetworkProbe = {
  /** False when the OS reports no network connection. */
  isOnline?: () => boolean | Promise<boolean>
  lookup?: (hostname: string) => Promise<unknown>
  timeoutMs?: number
}

// Only the desktop host can read the OS connection state; elsewhere the lookups alone tell.
let osOnlineReader: (() => boolean) | undefined

/** Installs the desktop host's reader of the OS connection state. */
export function setHostOnlineReader(reader: (() => boolean) | undefined): void {
  osOnlineReader = reader
}

/** True when the OS reports no connection, or none of `hostnames` resolves within 1.5 s. */
export async function hostNetworkOffline(
  hostnames: readonly string[] = AGENT_SERVICE_HOSTS,
  probe: HostNetworkProbe = {}
): Promise<boolean> {
  const online = await Promise.resolve()
    .then(probe.isOnline ?? osOnlineReader ?? (() => true))
    .catch(() => true)
  if (!online) {
    return true
  }
  if (hostnames.length === 0) {
    return false
  }
  const resolve = probe.lookup ?? lookup
  // Any one name resolving is enough: the host reaches its resolver.
  const lookups = hostnames.map((hostname) => Promise.resolve().then(() => resolve(hostname)))
  const resolved = await withTimeout(
    Promise.any(lookups).then(() => true),
    probe.timeoutMs ?? LOOKUP_DEADLINE_MS,
    false
  )
  return !resolved
}
