import type { WslKnotportdConnection } from './wsl-knotportd-connection-types'
import type { WslHostUpdateIntent } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import type { StartedPortForward } from '../../ssh/port-forwarding/ssh-port-forward-provider'
import type { WslKnotportdConnectionStatus } from './wsl-knotportd-connection-status'
import type {
  WslKnotportdConnectDeployOptions,
  WslKnotportdLaunch
} from './wsl-knotportd-launch-contract'

export type WslKnotportdConnectOptions = WslKnotportdConnectDeployOptions & {
  environmentId?: string
  label?: string
  /** Rebinds a port a persisted pairing offer already names; 0 or absent picks a free one. */
  localPort?: number
  intent?: WslHostUpdateIntent
  signal?: AbortSignal
  /** What `onChange` reports while this connect runs and once it is ready (liveness recovery). */
  status?: WslKnotportdConnectStatus
  /** E9 no-boot reconnect: refuse unless this confirms the distro runs, right before any spawn. */
  requireRunning?: (distro: string) => Promise<boolean>
}

export type WslKnotportdConnectStatus = {
  pending: WslKnotportdConnectionStatus
  ready: WslKnotportdConnectionStatus
}

export type ActiveWslKnotportdConnection = {
  connection: WslKnotportdConnection
  forward: StartedPortForward
}

export type InFlightWslKnotportdConnect = {
  promise: Promise<WslKnotportdConnection>
  noBoot: boolean
}

/** Whether a ready launch reports anything the held connection does not show yet. */
export function launchChangesConnection(
  connection: WslKnotportdConnection,
  launch: Extract<WslKnotportdLaunch, { outcome: 'ready' }>,
  pairingOffer: string
): boolean {
  return (
    pairingOffer !== connection.pairingOffer ||
    launch.fullVersion !== connection.fullVersion ||
    launch.pid !== connection.pid ||
    JSON.stringify(launch.deferredUpdate ?? null) !== JSON.stringify(connection.deferredUpdate)
  )
}
