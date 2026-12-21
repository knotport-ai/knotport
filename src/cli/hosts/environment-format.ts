import type {
  KnownRuntimeEnvironment,
  PublicKnownRuntimeEnvironment
} from '../../shared/remote-runtime/host-catalog/runtime-environments'
import { classifyRemotePairingHostname } from '../../shared/remote-runtime/pairing/remote-pairing-address'
import { isRuntimeRelayEndpoint } from '../../shared/remote-runtime/pairing/runtime-relay-endpoint'
import { escapeTerminalControlCharacters } from '../../shared/terminal/output/terminal-control-character-escape'
import { formatTextTable } from '../output/text-table'
import type { EnvironmentReachability } from './environment-status-probe'

/** How this machine reaches a saved server, read from its preferred endpoint without dialing it. */
export type EnvironmentTransport =
  | 'relay'
  | 'ssh-tunnel'
  | 'wsl'
  | 'loopback'
  | 'lan'
  | 'tailscale'
  | 'public'
  | 'custom'

export type EnvironmentListEntry = PublicKnownRuntimeEnvironment & {
  transport: EnvironmentTransport
  /** Absent when no running Knotport could say which host is the default. */
  isDefault?: boolean
  /** Present only with --check. */
  reachability?: EnvironmentReachability
}

export type EnvironmentListResult = {
  environments: EnvironmentListEntry[]
  /** False when Knotport is not running here, so no row carries a default marker. */
  defaultHostKnown: boolean
  /** Null while the default host is this computer. */
  defaultEnvironmentId: string | null
}

export function describeEnvironmentTransport(
  environment: Pick<
    KnownRuntimeEnvironment,
    | 'endpoints'
    | 'preferredEndpointId'
    | 'connectionDependency'
    | 'knotportdDeployment'
    | 'sshAccess'
  >
): EnvironmentTransport {
  if (environment.knotportdDeployment?.kind === 'wsl') {
    return 'wsl'
  }
  if (
    environment.connectionDependency === 'ssh-tunnel' ||
    environment.knotportdDeployment ||
    environment.sshAccess
  ) {
    return 'ssh-tunnel'
  }
  const endpoint = (
    environment.endpoints.find((entry) => entry.id === environment.preferredEndpointId) ??
    environment.endpoints[0]
  )?.endpoint
  if (!endpoint) {
    return 'custom'
  }
  if (isRuntimeRelayEndpoint(endpoint)) {
    return 'relay'
  }
  try {
    return classifyRemotePairingHostname(new URL(endpoint).hostname)
  } catch {
    return 'custom'
  }
}

export function formatEnvironmentList(result: EnvironmentListResult): string {
  if (result.environments.length === 0) {
    return 'No saved environments.'
  }
  const withStatus = result.environments.some((environment) => environment.reachability)
  const header = [
    'ID',
    'NAME',
    'DEFAULT',
    'TRANSPORT',
    ...(withStatus ? ['STATUS'] : []),
    'LAST USED'
  ]
  const rows = result.environments.map((environment) => [
    environment.id,
    escapeTerminalControlCharacters(environment.name, true),
    environment.isDefault === undefined ? '?' : environment.isDefault ? 'yes' : '-',
    environment.transport,
    ...(withStatus ? [formatReachability(environment.reachability)] : []),
    environment.lastUsedAt === null
      ? 'never'
      : (new Date(environment.lastUsedAt).toJSON() ?? 'unknown')
  ])
  const table = formatTextTable(header, rows)
  return result.defaultHostKnown
    ? table
    : `${table}\n\nKnotport is not running here, so the default host for new projects is unknown (?).`
}

function formatReachability(reachability: EnvironmentReachability | undefined): string {
  if (!reachability) {
    return 'unknown'
  }
  return reachability.status === 'online' ? 'online' : `offline (${reachability.reason})`
}

export function formatEnvironment(environment: PublicKnownRuntimeEnvironment): string {
  return [
    `id: ${environment.id}`,
    `name: ${environment.name}`,
    `runtimeId: ${environment.runtimeId ?? 'unknown'}`,
    `lastUsedAt: ${environment.lastUsedAt ?? 'never'}`,
    `preferredEndpointId: ${environment.preferredEndpointId}`,
    ...environment.endpoints.map(
      (endpoint) => `endpoint: ${endpoint.id} ${endpoint.kind} ${endpoint.endpoint}`
    )
  ].join('\n')
}
