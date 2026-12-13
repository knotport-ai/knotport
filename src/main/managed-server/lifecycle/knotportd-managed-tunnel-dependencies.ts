import type { SshConnectionManager } from '../../ssh/connection/ssh-connection-manager'
import type { SshPortForwardManager } from '../../ssh/port-forwarding/ssh-port-forward'
import type {
  KnotportdManagedServingCheck,
  KnotportdManagedTunnelProbe
} from './knotportd-managed-tunnel-resume'
import type { getSshTargetRegistryStore } from '../../ssh/targets/ssh-target-registry'
import type { KnotportdManagedTunnelTargeting } from './knotportd-managed-tunnel-target'

export type KnotportdManagedTunnelDependencies = {
  getConnectionManager: () => SshConnectionManager | null
  getTargetStore: () => ReturnType<typeof getSshTargetRegistryStore>
  forwardManager?: SshPortForwardManager
  probeTunnel?: KnotportdManagedTunnelProbe
  targeting?: KnotportdManagedTunnelTargeting
  /** Start proven-stopped servers after a fresh forward opens. */
  ensureServing?: KnotportdManagedServingCheck
}
