import { refreshManagedKnotportdPairing } from '../../../shared/remote-runtime/host-store/runtime-environment-managed-knotportd-store'
import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  getKnotportdSshDeployment,
  getPreferredPairingOffer,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { ServeReadiness } from '../../server/serve-readiness'
import { tunneledKnotportdPairingCode } from './knotportd-tunneled-pairing'

/** Saves the pairing a managed server published after an update, rollback or restart. */
export async function refreshMaintainedKnotportdPairing(
  userDataPath: string,
  environmentId: string,
  readiness: ServeReadiness
): Promise<KnownRuntimeEnvironment> {
  // Reuse the enrolled grant after restart so pairing cannot replace this desktop’s identity (#29042).
  // Re-read because census may have repaired pairing or moved the tunnel port meanwhile.
  const current = await resolveEnvironment(userDataPath, environmentId)
  const localPort = getKnotportdSshDeployment(current)?.localPort
  if (localPort === undefined) {
    throw new Error('This server is no longer managed over SSH.')
  }
  const enrolled = getPreferredPairingOffer(current)
  const pairingCode = tunneledKnotportdPairingCode(readiness, localPort, enrolled)
  return await refreshManagedKnotportdPairing(userDataPath, environmentId, pairingCode)
}
