// Lost channels drop their sockets but keep the listener; tunnel reconnect logic owns recovery.
import { KnotportdStdioBridgeUnavailableError } from '../../knotportd/diagnostics/knotportd-host-unavailable'
import type { KnotportdHostTransport } from '../install/knotportd-host-transport'
import {
  checkKnotportdStdioBridge,
  openKnotportdStdioBridgeChannel,
  resolveKnotportdStdioBridge,
  type KnotportdStdioBridge
} from './knotportd-stdio-bridge'
import { listenKnotportdStdioBridge } from './knotportd-stdio-bridge-listener'

import type { RemoteCommandChannel } from '../install/remote-install-transport'
import type { SshConnection } from '../../ssh/connection/ssh-connection'
import type {
  PortForwardStartOptions,
  SshPortForwardProvider,
  StartedPortForward
} from '../../ssh/port-forwarding/ssh-port-forward-provider'

export type KnotportdStdioBridgeDependencies = {
  resolveBridge: (conn: KnotportdHostTransport, port: number) => Promise<KnotportdStdioBridge>
  checkBridge: (conn: KnotportdHostTransport, bridge: KnotportdStdioBridge) => Promise<unknown>
  openChannel: (
    conn: KnotportdHostTransport,
    bridge: KnotportdStdioBridge
  ) => Promise<RemoteCommandChannel>
}

export const KNOTPORTD_STDIO_BRIDGE_DEPENDENCIES: KnotportdStdioBridgeDependencies = {
  resolveBridge: resolveKnotportdStdioBridge,
  checkBridge: checkKnotportdStdioBridge,
  openChannel: openKnotportdStdioBridgeChannel
}

export class KnotportdStdioBridgePortForwardProvider implements SshPortForwardProvider {
  constructor(
    private readonly dependencies: KnotportdStdioBridgeDependencies = KNOTPORTD_STDIO_BRIDGE_DEPENDENCIES
  ) {}

  canHandle(conn: SshConnection): boolean {
    return conn.getClient() !== null || conn.usesSystemSshTransport()
  }

  start(conn: SshConnection, options: PortForwardStartOptions): Promise<StartedPortForward> {
    return startKnotportdStdioBridge(conn, options, this.dependencies)
  }
}

export async function startKnotportdStdioBridge(
  host: KnotportdHostTransport,
  options: PortForwardStartOptions,
  deps: KnotportdStdioBridgeDependencies,
  maxChannels?: number
): Promise<StartedPortForward> {
  let bridge: Promise<KnotportdStdioBridge> | null = null
  // Retry failed bridge resolution on the next socket.
  const resolveBridge = (): Promise<KnotportdStdioBridge> => {
    bridge ??= deps.resolveBridge(host, options.remotePort).catch((error: unknown) => {
      bridge = null
      throw error
    })
    return bridge
  }
  try {
    await deps.checkBridge(host, await resolveBridge())
  } catch (error) {
    if (error instanceof KnotportdStdioBridgeUnavailableError) {
      throw error
    }
    // Lost contact does not prove bridge absence; let new sockets resolve it again.
    console.warn('[ssh] Knotport stdio bridge check was unverifiable:', error)
  }
  return listenKnotportdStdioBridge(
    options,
    async () => {
      const resolved = await resolveBridge()
      return { channel: await deps.openChannel(host, resolved), mode: resolved.mode }
    },
    maxChannels
  )
}
