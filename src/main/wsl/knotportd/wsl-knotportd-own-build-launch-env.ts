import { hostMallocTunablesLaunchEnv } from '../../memory/host-malloc-tunables'
import type { KnotportdHostTransport } from '../../managed-server/install/knotportd-host-transport'

/** An older slot would leak GLIBC_TUNABLES to user shells, so only this build's own slot gets it. */
export function withOwnBuildLaunchEnv<T extends KnotportdHostTransport>(
  conn: T,
  ownBuildVersion: () => string | null
): T {
  const knotportdLaunchEnv: KnotportdHostTransport['knotportdLaunchEnv'] = async (launch) => [
    ...((await conn.knotportdLaunchEnv?.(launch)) ?? []),
    ...(launch.fullVersion === ownBuildVersion() ? hostMallocTunablesLaunchEnv() : [])
  ]
  // Delegate rather than spread so prototype methods survive; #private fields would still need explicit forwarding.
  return Object.create(conn, { knotportdLaunchEnv: { value: knotportdLaunchEnv } })
}
