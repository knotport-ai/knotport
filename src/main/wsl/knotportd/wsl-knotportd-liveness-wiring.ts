/** C7 supplies visible demand; these production probes serve the WSL liveness supervisor. */
import {
  probeThenWatchWslKnotportdBridges,
  type WslKnotportdBridgeActivity
} from './wsl-knotportd-bridge-activity'
import { pairedRuntimeConnectionFromOffer } from '../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import {
  type KnotportdTerminalCensus,
  UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import { requestKnotportdTerminalCensus } from '../../managed-server/lifecycle/knotportd-terminal-census-client'
import { subscribeSystemPowerLifecycle } from '../../power/system-power-lifecycle'
import {
  deferUntilWslDistroRunning,
  readSettledConfirmedRunningWslDistros
} from '../discovery/wsl-background-distro-gate'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import { readWslGuestIdentity } from '../execution/wsl-guest-process-identity'
import type { WslKnotportdConnection } from './wsl-knotportd-connection-types'
import type { WslKnotportdConnectionManager } from './wsl-knotportd-connection'
import { defaultWslKnotportdEnvironmentId } from './wsl-knotportd-deploy'
import { EXIT_SETTLE_MS } from './wsl-knotportd-liveness-evidence'
import { requireConfirmedRunning } from './wsl-knotportd-connection-errors'
import { WslKnotportdLivenessSupervisor } from './wsl-knotportd-liveness-supervisor'
import { createWslKnotportdHostTransport } from './wsl-knotportd-host-transport'
import { openWslKnotportdWatch } from './wsl-knotportd-watch'
import { isWslHostIdleStopped } from '../host-lifecycle/wsl-host-idle-stop'

function transportFor(distro: string, environmentId = defaultWslKnotportdEnvironmentId(distro)) {
  return createWslKnotportdHostTransport({
    target: { kind: 'wsl', id: environmentId, distro, label: distro }
  })
}

/** Every session counts (activation time 0): liveness asks how many survived, not how new. */
function collectWslKnotportdCensus(
  connection: WslKnotportdConnection
): Promise<KnotportdTerminalCensus> {
  const offer = parsePairingCode(connection.pairingOffer)
  return offer
    ? requestKnotportdTerminalCensus(pairedRuntimeConnectionFromOffer(offer), 0)
    : Promise.resolve(UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS)
}

export function createWslKnotportdLivenessSupervisor(options: {
  manager: WslKnotportdConnectionManager
  bridgeActivity: WslKnotportdBridgeActivity
  holder: WslDistroHolder
  hasUserVisibleWork: (distro: string) => boolean | Promise<boolean>
}): WslKnotportdLivenessSupervisor {
  return new WslKnotportdLivenessSupervisor({
    manager: options.manager,
    readRunning: ({ distro, exitedAt, probedAfter }) => {
      const settled =
        exitedAt === null || exitedAt === undefined ? undefined : exitedAt + EXIT_SETTLE_MS
      return readSettledConfirmedRunningWslDistros(
        distro,
        probedAfter === undefined ? settled : Math.max(settled ?? -Infinity, probedAfter)
      )
    },
    readIdentity: (distro, knotportdPid) =>
      readWslGuestIdentity(transportFor(distro), knotportdPid),
    openWatch: (connection) =>
      probeThenWatchWslKnotportdBridges(
        () =>
          openWslKnotportdWatch(
            transportFor(connection.distro, connection.environmentId),
            connection.remotePort
          ),
        options.bridgeActivity,
        connection.environmentId
      ),
    collectCensus: collectWslKnotportdCensus,
    hasUserVisibleWork: options.hasUserVisibleWork,
    // Registered hosts use the default id; the idle-stop close lands before the exit's settle ends.
    wasIdleStopped: (distro) => isWslHostIdleStopped(defaultWslKnotportdEnvironmentId(distro)),
    deferUntilRunning: deferUntilWslDistroRunning,
    requireRunning: async (distro) =>
      requireConfirmedRunning(await readSettledConfirmedRunningWslDistros(distro), distro),
    // Liveness is background work: the holder may re-spawn only into a distro that runs (E9).
    ensureHolder: (distro) =>
      options.holder.ensureHeld(distro, {
        requireRunning: async () =>
          requireConfirmedRunning(await readSettledConfirmedRunningWslDistros(distro), distro)
      }),
    subscribePower: subscribeSystemPowerLifecycle
  })
}
