// Whether a bot's Knotport Cloud features wait on this window's Knotport sign-in.
import { useAppStore } from '@/store'
import { useBotHostConnectorStatus } from '@/lib/bot-catalog'
import { knotportCloudNeedsSignIn } from '../../../../shared/bots/host-knotport-sign-in'
import type { KnotportProfileAuthStatus } from '../../../../shared/knotport-profiles/knotport-profiles'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

function signedOut(status: KnotportProfileAuthStatus | null): boolean {
  return status?.state === 'local' || status?.state === 'reconnect-required'
}

/** `useKnotportCloudSignedOut` for code outside React. */
export function readKnotportCloudSignedOut(
  hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
): boolean {
  return (
    hostId === LOCAL_EXECUTION_HOST_ID &&
    signedOut(useAppStore.getState().knotportProfileAuthStatus)
  )
}

/**
 * Whether Knotport Cloud features of `hostId`'s bots wait on this window's sign-in. Only this computer's:
 * Sign in here signs in this desktop, never a paired server.
 */
export function useKnotportCloudSignedOut(
  hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
): boolean {
  return useAppStore(
    (state) => hostId === LOCAL_EXECUTION_HOST_ID && signedOut(state.knotportProfileAuthStatus)
  )
}

/**
 * Whether this computer's bots wait on its Knotport sign-in: signed out, or signed in with a sign-in Knotport
 * Cloud refuses (its bots.list connector status), which only signing in again fixes.
 */
export function useKnotportCloudNeedsSignIn(): boolean {
  const signedOut = useKnotportCloudSignedOut(LOCAL_EXECUTION_HOST_ID)
  const connector = useBotHostConnectorStatus(LOCAL_EXECUTION_HOST_ID)
  return signedOut || knotportCloudNeedsSignIn(connector)
}
