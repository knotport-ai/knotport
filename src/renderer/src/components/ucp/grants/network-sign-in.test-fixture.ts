// Whose Knotport Network a window shows: this computer's own account, or that of the server a browser
// is paired with.
import { act } from '@testing-library/react'
import { vi } from 'vitest'
import { subscribeRuntimeClientEvents } from '@/runtime/rpc/subscriptions/runtime-client-events'
import { useAppStore } from '@/store'
import type { RuntimeRpcResponse } from '../../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { tagRuntimeSubscriptionReplayResponse } from '../../../../../shared/remote-runtime/rpc/runtime-subscription-replay'

/** As the sign-in status tells this computer's window, whether or not its account takes events. */
export function signInHere(userId: string): Promise<void> {
  return act(async () =>
    useAppStore.setState({
      knotportProfileAuthStatus: {
        activeProfileId: 'profile-1',
        state: 'connected',
        configured: true,
        persistence: 'encrypted',
        cloud: {
          cloudProfileId: `cloud-${userId}`,
          userId,
          email: `${userId}@example.test`,
          linkedAt: 1
        }
      }
    })
  )
}

/** Until `leaveNetworkSignIn`, the window is a browser paired with this server. */
export function pairBrowserWith(serverId: string): void {
  vi.stubGlobal('__KNOTPORT_WEB_CLIENT__', true)
  useAppStore.setState({
    runtimeEnvironments: [
      {
        id: serverId,
        name: 'Server',
        createdAt: 1,
        updatedAt: 1,
        lastUsedAt: null,
        runtimeId: null,
        endpoints: [],
        preferredEndpointId: ''
      }
    ]
  })
}

/** The app's real stream of what this server tells it. The answer says that the stream is there, as a
 *  new one or the same one `again` after an outage; nothing of what was told in between comes with it. */
export async function streamFrom(
  serverId: string
): Promise<(stream: 'new' | 'again') => Promise<void>> {
  let onResponse: ((response: RuntimeRpcResponse<unknown>) => void) | undefined
  vi.stubGlobal('api', {
    ...window.api,
    runtimeEnvironments: {
      subscribe: (_args: unknown, callbacks: { onResponse: NonNullable<typeof onResponse> }) => {
        onResponse = callbacks.onResponse
        return Promise.resolve({ unsubscribe: () => {} })
      }
    }
  })
  await subscribeRuntimeClientEvents(serverId, () => {})
  return (stream) =>
    act(async () => {
      const ready: RuntimeRpcResponse<unknown> = {
        id: 'stream-1',
        ok: true,
        result: { type: 'ready', subscriptionId: 'subscription-1' },
        _meta: { runtimeId: 'runtime-1' }
      }
      onResponse?.(stream === 'again' ? tagRuntimeSubscriptionReplayResponse(ready) : ready)
    })
}

export function leaveNetworkSignIn(): void {
  vi.unstubAllGlobals()
  useAppStore.setState({ knotportProfileAuthStatus: null, runtimeEnvironments: [] })
}
