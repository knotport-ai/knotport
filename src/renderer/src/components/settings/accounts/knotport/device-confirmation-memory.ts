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

type Confirmation = { key: string; flow: DeviceConfirmationFlow }
let current: (Confirmation & { stopWatching: () => void }) | null = null

function clearConfirmation(): void {
  const prior = current
  current = null
  prior?.stopWatching()
  prior?.flow.dispose()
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
  const session = security.sessions.find(({ current: isCurrent }) => isCurrent)
  const key = JSON.stringify([accountScope, session?.id, session?.deviceId, security.email.address])
  if (current?.key === key) {
    return current
  }
  clearConfirmation()
  const stopAuth = useAppStore.subscribe(({ knotportProfileAuthStatus }, previous) => {
    if (
      knotportProfileAuthStatus !== previous.knotportProfileAuthStatus &&
      deviceConfirmationAccountScope(knotportProfileAuthStatus) !== accountScope
    ) {
      clearConfirmation()
    }
  })
  // People withdraws the old session even when the next sign-in belongs to the same account.
  const stopPeople = people.onChanged?.((snapshot) => {
    if (snapshot.status === 'off') {
      clearConfirmation()
    }
  })
  current = {
    key,
    flow: createDeviceConfirmationFlow({
      requestCode: () => people.requestDeviceConfirmationCode(),
      confirm: (proof) => people.confirmDeviceWithProof(proof)
    }),
    stopWatching: () => {
      stopAuth()
      stopPeople?.()
    }
  }
  return current
}
