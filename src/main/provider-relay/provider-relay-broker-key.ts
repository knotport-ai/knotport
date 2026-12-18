import { createHash, randomUUID } from 'node:crypto'
import { BoundedMap } from '../../shared/collections/bounded-map'
import {
  isAgentBrokerEnv,
  readInjectedAgentRpcEndpoint,
  readInjectedAgentCapabilityToken
} from '../../shared/security/agent-capability-env'
import { verifySessionCapabilityToken } from '../security/session-capability-token'

// A process-local generation, independent of all signing material. A new app can reuse
// the same socket name, but its registry still rejects the previous app's credentials.
const brokerGeneration = randomUUID()

type LaunchEnv = Readonly<Record<string, string | undefined>> | undefined

// Keep only the deadline and a one-way broker fingerprint. A newly prepared launch does not replace a kept child's environment.
// Missing history (including a restart or an evicted entry) requires a fresh idle launch.
const launched = new BoundedMap<string, { expiresAt: number; broker: string }>({ maxEntries: 4096 })
// The broker tracks connection identity only. Providers expose different transports.
type BrokerConnection = { close: () => Promise<boolean> }
const refreshAt = new WeakMap<BrokerConnection, number>()
const invalidLaunch = new WeakSet<BrokerConnection>()

export function trackDirectBroker(
  connection: BrokerConnection,
  sessionId: string,
  reattached: boolean,
  ...environments: LaunchEnv[]
): void {
  const env = environments.find((value) => value && readInjectedAgentCapabilityToken(value))
  invalidLaunch.delete(connection)
  if (!env) {
    if (environments.some((value) => value && isAgentBrokerEnv(value))) {
      invalidLaunch.add(connection)
    }
    return
  }
  const checked = verifySessionCapabilityToken(readInjectedAgentCapabilityToken(env))
  if (!checked.ok || checked.payload.sessionId !== sessionId) {
    invalidLaunch.add(connection)
    return
  }
  const broker = directBrokerToolsKey('direct', ...environments)
  if (!reattached) {
    launched.set(sessionId, { expiresAt: checked.payload.expiresAt, broker })
  }
  const previous = launched.get(sessionId)
  refreshAt.set(connection, previous?.broker === broker ? previous.expiresAt : 0)
}

export function directBrokerRefreshDue(connection: BrokerConnection, now = Date.now()): boolean {
  return now >= (refreshAt.get(connection) ?? Infinity)
}

export function directBrokerRefresh(
  connection?: BrokerConnection,
  canRetire = true
): 'reconnect' | 'replace' | undefined {
  if (connection && invalidLaunch.has(connection)) {
    return 'reconnect'
  }
  if (connection && directBrokerRefreshDue(connection)) {
    return canRetire ? 'replace' : 'reconnect'
  }
  return undefined
}

type Refresh = boolean | 'pending' | undefined

/** Mandatory refresh waits for live work and durable replay. An idle relay returning
 * false has not acknowledged its replay yet, so hold the queued input. */
export async function brokerLaunchOutgrown(
  connection: BrokerConnection,
  toolsOutdated: boolean,
  owesWork: () => Promise<boolean>,
  kept?: (outdated: boolean, owes: () => Promise<boolean>) => Promise<Refresh>
): Promise<Refresh> {
  if (!directBrokerRefreshDue(connection)) {
    return kept?.(toolsOutdated, owesWork)
  }
  if (await owesWork()) {
    return false
  }
  const answer = await kept?.(true, owesWork)
  return answer === false || answer === 'pending' ? 'pending' : true
}

/** A kept provider's command environment is fixed at spawn. Include its broker in the
 * existing tools comparison so idle retirement and replay barriers also cover updates.
 * Never put a capability or socket path in a daemon note. */
export function directBrokerToolsKey(toolsKey: string, ...environments: LaunchEnv[]): string {
  const env = environments.find((value) => value && isAgentBrokerEnv(value))
  if (!env || !toolsKey) {
    return toolsKey
  }
  return createHash('sha256')
    .update(JSON.stringify([toolsKey, brokerGeneration, readInjectedAgentRpcEndpoint(env)]))
    .digest('hex')
}
