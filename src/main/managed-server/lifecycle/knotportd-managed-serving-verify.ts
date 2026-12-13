import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import type { KnotportdManagedServing } from './knotportd-managed-serving'
import { verifyManagedTunnelServing } from './knotportd-managed-tunnel'

/** Return unverifiable on failures rather than throwing. */
export function verifyKnotportdManagedServing(
  userDataPath: string,
  selector: string
): Promise<KnotportdManagedServing> {
  return Promise.resolve()
    .then(async () => verifyManagedTunnelServing(await resolveEnvironment(userDataPath, selector)))
    .catch((error: unknown) => ({ state: 'unverifiable', detail: String(error) }))
}
