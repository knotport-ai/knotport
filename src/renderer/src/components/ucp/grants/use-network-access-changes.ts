import { useEffect, useState } from 'react'
import { getPairedWebClientEnvironmentId } from '@/app-shell/platform/paired-web-client-host'
import {
  onNetworkAccessChanged,
  onNetworkAccountChanged
} from '@/lib/network-access-changed-window-event'
import { useAppStore } from '@/store'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'

/** The host whose account this window's Network calls go out as. */
function useNetworkHost(): ExecutionHostId {
  // A browser's calls to this app go to the server it is paired with, which tells it of changes too.
  const environmentId = useAppStore(getPairedWebClientEnvironmentId)
  return environmentId ? toRuntimeExecutionHostId(environmentId) : LOCAL_EXECUTION_HOST_ID
}

function useCountOf(
  on: (listener: () => void, hostId: ExecutionHostId) => () => void,
  hostId: ExecutionHostId
): number {
  const [count, setCount] = useState(0)
  useEffect(() => on(() => setCount((known) => known + 1), hostId), [on, hostId])
  return count
}

/** Counts the times this app's own account was told of a change; a new count means read again. */
export function useNetworkAccessChanges(): number {
  return useCountOf(onNetworkAccessChanged, useNetworkHost())
}

/** Who this window's Network calls go out as, as far as it is told. */
function useNetworkSignIn(): { hostId: ExecutionHostId; userId?: string; signIns: number } {
  const hostId = useNetworkHost()
  const userId = useAppStore((state) => state.knotportProfileAuthStatus?.cloud?.userId)
  return { hostId, userId, signIns: useCountOf(onNetworkAccountChanged, hostId) }
}

/** Whose Network this window shows. As a `key` it keeps one account's state from the next one's. */
export function useNetworkAccountKey(): string {
  const { hostId, userId, signIns } = useNetworkSignIn()
  // A browser is not told who its server is signed in as: there, each sign-in may be somebody else.
  return JSON.stringify([hostId, userId ?? signIns])
}

/** The same down to the sign-in, for what must not outlast it even when the account is the same. */
export function useNetworkSignInKey(): string {
  const { hostId, userId, signIns } = useNetworkSignIn()
  return JSON.stringify([hostId, userId, signIns])
}
