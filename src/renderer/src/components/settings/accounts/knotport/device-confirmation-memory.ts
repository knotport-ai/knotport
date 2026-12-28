import { useSyncExternalStore } from 'react'
import { clearAsyncCache, createAsyncCache } from '@/hooks/use-cached-async'
import { useAppStore } from '@/store'
import type { PeopleAccountSecurityOverview } from '../../../../../../shared/conversations/people'
import type { KnotportProfileAuthStatus } from '../../../../../../shared/knotport-profiles/knotport-profiles'
import {
  createDeviceConfirmationFlow,
  type DeviceConfirmationFlow
} from './device-confirmation-flow'

export function deviceConfirmationAccountScope(
  auth: KnotportProfileAuthStatus | null
): string | null {
  if (auth?.state !== 'connected' || !auth.cloud) {
    return null
  }
  const { cloud } = auth
  return JSON.stringify([
    auth.activeProfileId,
    auth.cloudApiBaseUrl,
    cloud.cloudProfileId,
    cloud.userId,
    cloud.email,
    Boolean(auth.managedGate?.blocked)
  ])
}

/** Each account's sign-in methods and devices, as last read under the sign-in under way. */
export const securityOverviews = createAsyncCache<PeopleAccountSecurityOverview>()

type Confirmation = { key: string; flow: DeviceConfirmationFlow }
let current: Confirmation | null = null

function clearConfirmation(): void {
  current?.flow.dispose()
  current = null
}

// Counts the sign-ins this window has seen. What one was allowed to do says nothing about the next, even
// for the same account, so everything read under it is forgotten when it ends.
let signInNumber = 0
let peopleOff = false
let watching = false
const signInListeners = new Set<() => void>()

function startNextSignIn(): void {
  clearConfirmation()
  clearAsyncCache(securityOverviews)
  signInNumber++
  signInListeners.forEach((listener) => listener())
}

/** Starts with the first card and never stops: a sign-in can end while Settings is closed. */
function watchSignIns(): void {
  if (watching) {
    return
  }
  watching = true
  useAppStore.subscribe(
    ({ knotportProfileAuthStatus: next }, { knotportProfileAuthStatus: last }) => {
      if (
        next !== last &&
        deviceConfirmationAccountScope(next) !== deviceConfirmationAccountScope(last)
      ) {
        startNextSignIn()
      }
    }
  )
  // People withdraws the old session even when the next sign-in belongs to the same account.
  window.api?.people?.onChanged?.(({ status }) => {
    if ((status === 'off') !== peopleOff) {
      peopleOff = status === 'off'
      startNextSignIn()
    }
  })
}

function subscribeToSignIn(listener: () => void): () => void {
  watchSignIns()
  signInListeners.add(listener)
  return () => {
    signInListeners.delete(listener)
  }
}

/** Changes whenever a sign-in ends, to tell its remembered values from the next one's. */
export function useSignInNumber(): number {
  return useSyncExternalStore(subscribeToSignIn, () => signInNumber)
}

function confirmationKey(
  accountScope: string,
  security: Extract<PeopleAccountSecurityOverview, { available: true }>
): string {
  const session = security.sessions.find(({ current: isCurrent }) => isCurrent)
  return JSON.stringify([accountScope, session?.id, session?.deviceId, security.email.address])
}

/** The confirmation under way for the overview last shown, to draw until a live one is read. */
export function lastDeviceConfirmation(
  accountScope: string,
  security: Extract<PeopleAccountSecurityOverview, { available: true }>
): Confirmation | null {
  return current?.key === confirmationKey(accountScope, security) ? current : null
}

/** Use the live security overview to revalidate the context each time Settings opens. */
export function deviceConfirmationForOverview(
  accountScope: string,
  security: Extract<PeopleAccountSecurityOverview, { available: true }>,
  pending: boolean
): Confirmation | null {
  const { people } = window.api
  if (!pending) {
    clearConfirmation()
    return null
  }
  const key = confirmationKey(accountScope, security)
  if (current?.key === key) {
    return current
  }
  clearConfirmation()
  current = {
    key,
    flow: createDeviceConfirmationFlow({
      requestCode: () => people.requestDeviceConfirmationCode(),
      confirm: (proof) => people.confirmDeviceWithProof(proof)
    })
  }
  return current
}
