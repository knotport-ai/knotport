import { parseExecutionHostId } from '../../shared/execution-host/execution-host'
import { RuntimeClient } from '../runtime/client'
import { getDefaultUserDataPath } from '../runtime/profile/metadata'

/**
 * The host new projects open on, as this machine's running Knotport reports it. `known` is false
 * when no runtime answers here (the app is closed, or predates the method): nothing can say then.
 */
export type DefaultHostReading = { known: false } | { known: true; environmentId: string | null }

const DEFAULT_HOST_TIMEOUT_MS = 5_000

export async function readDefaultHost(
  userDataPath = getDefaultUserDataPath()
): Promise<DefaultHostReading> {
  // Always this machine's own runtime: here --environment selects a saved server, it does not route.
  const local = new RuntimeClient(userDataPath, DEFAULT_HOST_TIMEOUT_MS, null, null)
  try {
    const response = await local.call<{ hostId: string }>('settings.getDefaultHost', undefined, {
      timeoutMs: DEFAULT_HOST_TIMEOUT_MS
    })
    const host = parseExecutionHostId(response.result.hostId)
    return { known: true, environmentId: host?.kind === 'runtime' ? host.environmentId : null }
  } catch {
    return { known: false }
  }
}
