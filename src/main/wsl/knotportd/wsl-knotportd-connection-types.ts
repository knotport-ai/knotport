import type { WslHostDeferredUpdate } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import type { PairingOffer } from '../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import type { KnotportdTunnelIdentity } from '../../managed-server/lifecycle/knotportd-managed-tunnel-identity'
import type { ServeReadiness } from '../../server/serve-readiness'
import type { KnotportdHostTransport } from '../../managed-server/install/knotportd-host-transport'
import type { StartedPortForward } from '../../ssh/port-forwarding/ssh-port-forward-provider'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import type { WslKnotportdConnectionStatus } from './wsl-knotportd-connection-status'
import type { WslKnotportdDeployOptions, WslKnotportdLaunch } from './wsl-knotportd-launch-contract'
import type { WslKnotportdHostTarget } from './wsl-knotportd-host-target'
import type { WslKnotportdPairingRecovery } from './wsl-knotportd-pairing-identity'
import type { WslKnotportdStdioBridgeOptions } from './wsl-knotportd-stdio-bridge'

/** One open bridge to a distro's knotportd, as the connection manager publishes it. */
export type WslKnotportdConnection = {
  distro: string
  environmentId: string
  /** The loopback port on this machine the pairing offer points at. */
  localPort: number
  /** knotportd's port inside the distro. */
  remotePort: number
  fullVersion: string
  /** knotportd's pid inside the distro, from its pid file; null when unreadable. */
  pid: number | null
  /** The Linux account knotportd runs as; null when the launch couldn't read it. */
  linuxUser: string | null
  /** The distro's default account when it differs from `linuxUser`. */
  defaultLinuxUser: string | null
  /** knotportd's pairing code, with its endpoint rewritten to `ws://127.0.0.1:<localPort>`. */
  pairingOffer: string
  /** An app update the incumbent `fullVersion` is waiting to take (live terminals). */
  deferredUpdate: WslHostDeferredUpdate | null
  close(): Promise<void>
}

export type WslKnotportdConnectionDependencies = {
  holder?: WslDistroHolder
  getPairingOffer?: (environmentId: string) => PairingOffer | null | Promise<PairingOffer | null>
  /** The bridge port the host's record saved: rebinding it keeps the pairing across app restarts. */
  recordedLocalPort?: (environmentId: string) => number | null | Promise<number | null>
  deployAndLaunch?: (
    distro: string,
    options: WslKnotportdDeployOptions
  ) => Promise<WslKnotportdLaunch>
  createTransport?: (target: WslKnotportdHostTarget) => KnotportdHostTransport
  listen?: (
    transport: KnotportdHostTransport,
    options: WslKnotportdStdioBridgeOptions
  ) => Promise<StartedPortForward>
  verifyIdentity?: (
    pairingOffer: string,
    readiness: ServeReadiness
  ) => Promise<KnotportdTunnelIdentity>
  /** Re-pairs a refused enrolled token; without it a refusal fails the connect. */
  pairingRecovery?: Omit<WslKnotportdPairingRecovery, 'environmentId'>
  /** A connection (re)opened, its offer changed, or its status moved; null once it closed. */
  onChange?: (
    distro: string,
    connection: WslKnotportdConnection | null,
    status: WslKnotportdConnectionStatus
  ) => void
}
