import { runtimeCloudEvents, startRuntimeCloudEvents } from '../../mcp-events/mcp-events-runtime'
import type { CloudEvents } from '../../mcp-events/cloud-events'
import { mainProcessState as state } from '../main-process-state'

/** The desktop's or Electron `knotport serve`'s events from Knotport Cloud, as its own account. They
 *  wait for the proxy by themselves, and the quit that stops the event inbox stops them. */
export function startMainProcessCloudEvents(): void {
  if (state.core.runtime) {
    startRuntimeCloudEvents(state.core.runtime, {
      whenNetworkReady: state.initialProxyApplicationReady,
      isFenced: () => state.isQuitting
    })
  }
}

/** For the sign-in and sign-out hooks. */
export function mainProcessCloudEvents(): CloudEvents | null {
  return state.core.runtime ? runtimeCloudEvents(state.core.runtime) : null
}
