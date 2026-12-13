/** Use the managed SSH repair gate for refused WSL enrollment: serialize, cap attempts and require the pinned host key. Read new offers inside the local distro. */
import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  findWslHostDeployment,
  refreshWslHostPairing
} from '../../../shared/remote-runtime/host-store/runtime-environment-wsl-host-store'
import type { KnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { readActiveManagedKnotportdReadiness } from '../../managed-server/lifecycle/knotportd-managed-bound-port'
import {
  ManagedKnotportdPairingRepairs,
  type ManagedKnotportdPairingRepairDeps
} from '../../managed-server/lifecycle/knotportd-managed-pairing-repair'

import { KnotportdManagedPairingRepairFailedError } from '../../managed-server/lifecycle/knotportd-managed-pairing-repair-failure'
import { notifyManagedKnotportdPairingRepaired } from '../../managed-server/lifecycle/knotportd-managed-pairing-repaired-listener'
import type { WslKnotportdHostTarget } from './wsl-knotportd-host-target'
import {
  type WslKnotportdHostTransport,
  createWslKnotportdHostTransport
} from './wsl-knotportd-host-transport'
import type { WslKnotportdPairingRecovery } from './wsl-knotportd-pairing-identity'

type WslKnotportdHostAccess = {
  target: WslKnotportdHostTarget
  connection: WslKnotportdHostTransport
}

export function liveWslKnotportdPairingRepairDeps(
  userDataPath: string
): ManagedKnotportdPairingRepairDeps<WslKnotportdHostAccess> {
  const record = async (environmentId: string) => {
    const found = await findWslHostDeployment(userDataPath, environmentId)
    if (!found) {
      throw new KnotportdManagedPairingRepairFailedError('this server is not a WSL host')
    }
    return found
  }
  return {
    resolve: async (environmentId) => await resolveEnvironment(userDataPath, environmentId),
    connect: async (environment: KnownRuntimeEnvironment) => {
      const target: WslKnotportdHostTarget = {
        kind: 'wsl',
        id: environment.id,
        distro: (await record(environment.id)).distro,
        label: environment.name
      }
      return { target, connection: createWslKnotportdHostTransport({ target }) }
    },
    readReadiness: async (access) => {
      try {
        return await readActiveManagedKnotportdReadiness(access)
      } finally {
        access.connection.dispose()
      }
    },
    ports: async (environment) => {
      const found = await findWslHostDeployment(userDataPath, environment.id)
      return found ? { localPort: found.localPort, remotePort: found.remotePort } : null
    },
    refresh: async (environmentId, pairingCode) => {
      const { localPort, remotePort } = await record(environmentId)
      return (
        await refreshWslHostPairing(userDataPath, environmentId, {
          pairingCode,
          localPort,
          remotePort
        })
      ).environment
    },
    repaired: notifyManagedKnotportdPairingRepaired,
    now: Date.now
  }
}

/** One gate per desktop, so the cap and a standing failure hold across every WSL connect. */
export function createWslKnotportdPairingRecovery(
  userDataPath: string,
  deps: ManagedKnotportdPairingRepairDeps<WslKnotportdHostAccess> = liveWslKnotportdPairingRepairDeps(
    userDataPath
  )
): Omit<WslKnotportdPairingRecovery, 'environmentId'> {
  return { repairs: new ManagedKnotportdPairingRepairs(deps), resolve: deps.resolve }
}
