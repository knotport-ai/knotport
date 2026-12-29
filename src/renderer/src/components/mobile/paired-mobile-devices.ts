import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type {
  PhoneLiveTransport,
  PhoneRoutePolicy
} from '../../../../shared/remote-runtime/pairing/phone-route-policy'

export type PairedMobileDevice = {
  deviceId: string
  name: string
  pairedAt: number
  lastSeenAt: number
  // The device's last sign-in used the older E2EE framing.
  usesLegacyEncryption?: boolean
  // Paired by an app from before single-use pairing codes.
  olderPairingMethod?: true
  canApproveOwnerBotExecution?: boolean
  ownerBotExecution?: boolean
  // The phone may list this computer's tasks, answer their decisions and start new ones.
  taskAccess?: boolean
  routePolicy?: PhoneRoutePolicy
  liveTransport?: PhoneLiveTransport
}

type PairedMobileDevicesSnapshot = {
  devices: readonly PairedMobileDevice[]
  loaded: boolean
  loading: boolean
  // Distinguish failed loading from a confirmed empty device list.
  error: boolean
}

type RefreshPairedMobileDevicesOptions = {
  force?: boolean
}

const EMPTY_SNAPSHOT: PairedMobileDevicesSnapshot = {
  devices: [],
  loaded: false,
  loading: false,
  error: false
}

let snapshot = EMPTY_SNAPSHOT
// Share device-list IPC across Sidebar, Mobile and Settings so simultaneous mounts do not fan out.
let activeRequest: {
  id: number
  promise: Promise<readonly PairedMobileDevice[]>
} | null = null
let latestRequestId = 0
// Reads nothing awaits (after a devices-changed push, on reconnect, after granting task access) say why
// they failed, here where they fail. A caller that comes to await one says it instead, as callers of
// direct reads do, so each failure is said once.
const unattendedRequestIds = new Set<number>()

const listeners = new Set<() => void>()

function publish(nextSnapshot: PairedMobileDevicesSnapshot): void {
  snapshot = nextSnapshot
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): PairedMobileDevicesSnapshot {
  return snapshot
}

// Return the current request or published devices when superseded, never data the cache already rejected.
function supersededResult(
  requestId: number
): Promise<readonly PairedMobileDevice[]> | readonly PairedMobileDevice[] {
  // A caller of the superseded read now waits on the newer one, so that one has a caller to say why.
  if (activeRequest && !unattendedRequestIds.has(requestId)) {
    unattendedRequestIds.delete(activeRequest.id)
  }
  return activeRequest?.promise ?? snapshot.devices
}

export function getPairedMobileDevicesSnapshot(): readonly PairedMobileDevice[] {
  return snapshot.devices
}

export function replacePairedMobileDevices(devices: readonly PairedMobileDevice[]): void {
  latestRequestId += 1
  activeRequest = null
  publish({
    devices: [...devices],
    loaded: true,
    loading: false,
    error: false
  })
}

const TASK_ACCESS_DECIDED_KEY = 'knotport.mobile.taskAccessDecided'
const NEW_PHONE_WINDOW_MS = 30 * 60_000

function taskAccessDecided(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(TASK_ACCESS_DECIDED_KEY) ?? '[]')
    return new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

export function rememberTaskAccessDecision(deviceId: string): void {
  const decided = taskAccessDecided()
  decided.add(deviceId)
  try {
    localStorage.setItem(TASK_ACCESS_DECIDED_KEY, JSON.stringify([...decided].slice(-200)))
  } catch {
    // Without storage the phone may be offered access again; the switch still turns it off.
  }
}

// A phone the owner just paired from this page gets task access once, the purpose of pairing it.
// Later changes are the owner's: a phone switched off here is never switched back on.
function grantTaskAccessToNewPhones(devices: readonly PairedMobileDevice[]): void {
  const decided = taskAccessDecided()
  const now = Date.now()
  for (const device of devices) {
    if (
      device.taskAccess === false &&
      device.lastSeenAt > 0 &&
      now - device.pairedAt < NEW_PHONE_WINDOW_MS &&
      !decided.has(device.deviceId)
    ) {
      rememberTaskAccessDecision(device.deviceId)
      void window.api.mobile
        .setTaskAccess({ deviceId: device.deviceId, enabled: true })
        .then(({ saved }) => (saved ? readPairedMobileDevices({ force: true }, false) : undefined))
        .catch(() => undefined)
    }
  }
}

export function refreshPairedMobileDevices(
  options: RefreshPairedMobileDevicesOptions = {}
): Promise<readonly PairedMobileDevice[]> {
  return readPairedMobileDevices(options, true)
}

function readPairedMobileDevices(
  { force = false }: RefreshPairedMobileDevicesOptions,
  attended: boolean
): Promise<readonly PairedMobileDevice[]> {
  if (activeRequest && !force) {
    unattendedRequestIds.delete(activeRequest.id)
    return activeRequest.promise
  }

  const requestId = latestRequestId + 1
  latestRequestId = requestId
  if (!attended) {
    unattendedRequestIds.add(requestId)
  }
  publish({ ...snapshot, loading: true })

  const promise = window.api.mobile
    .listDevices()
    .then((result) => {
      const devices = [...result.devices]
      if (requestId !== latestRequestId) {
        return supersededResult(requestId)
      }
      grantTaskAccessToNewPhones(devices)
      publish({
        devices,
        loaded: true,
        loading: false,
        error: false
      })
      return devices
    })
    .catch((error: unknown) => {
      if (requestId !== latestRequestId) {
        return supersededResult(requestId)
      }
      if (unattendedRequestIds.has(requestId)) {
        console.error('mobile.listDevices failed', error)
      }
      // Keep loaded true to prevent automatic retry loops; error allows explicit or reconnect recovery.
      publish({
        ...snapshot,
        loaded: true,
        loading: false,
        error: true
      })
      throw error
    })
    .finally(() => {
      unattendedRequestIds.delete(requestId)
      if (activeRequest?.id === requestId) {
        activeRequest = null
      }
    })

  activeRequest = { id: requestId, promise }
  return promise
}

// A revoke removes descendants one save at a time; one trailing refresh reads the settled list.
const DEVICES_CHANGED_REFRESH_DELAY_MS = 150
let devicesChangedTimer: number | null = null
let unsubscribeDevicesChanged: (() => void) | null = null

function refreshAfterDevicesChanged(): void {
  if (devicesChangedTimer !== null) {
    window.clearTimeout(devicesChangedTimer)
  }
  devicesChangedTimer = window.setTimeout(() => {
    devicesChangedTimer = null
    // Force: an in-flight read may predate the change and would be reused otherwise.
    void readPairedMobileDevices({ force: true }, false).catch(() => {})
  }, DEVICES_CHANGED_REFRESH_DELAY_MS)
}

// Share one focus/online recovery listener so failed loads retry without polling or per-consumer IPC fan-out.
let enabledConsumerCount = 0

function recoverPairedMobileDevicesOnReconnect(): void {
  if (enabledConsumerCount > 0 && snapshot.error) {
    void readPairedMobileDevices({ force: true }, false).catch(() => {})
  }
}

function addRecoveryConsumer(): () => void {
  if (enabledConsumerCount === 0) {
    window.addEventListener('focus', recoverPairedMobileDevicesOnReconnect)
    window.addEventListener('online', recoverPairedMobileDevicesOnReconnect)
    // Pairings finish in main while the window may be hidden or unfocused, so focus-gated polling misses them.
    unsubscribeDevicesChanged = window.api.mobile.onDevicesChanged(refreshAfterDevicesChanged)
  }
  enabledConsumerCount += 1
  return () => {
    enabledConsumerCount -= 1
    if (enabledConsumerCount === 0) {
      removeRecoveryListeners()
    }
  }
}

function removeRecoveryListeners(): void {
  window.removeEventListener('focus', recoverPairedMobileDevicesOnReconnect)
  window.removeEventListener('online', recoverPairedMobileDevicesOnReconnect)
  unsubscribeDevicesChanged?.()
  unsubscribeDevicesChanged = null
  if (devicesChangedTimer !== null) {
    window.clearTimeout(devicesChangedTimer)
    devicesChangedTimer = null
  }
}

export function usePairedMobileDevices({
  enabled = true,
  refreshOnMount = true
}: {
  enabled?: boolean
  refreshOnMount?: boolean
} = {}): {
  devices: readonly PairedMobileDevice[]
  loaded: boolean
  loading: boolean
  error: boolean
  hasPairedDevice: boolean
  refresh: typeof refreshPairedMobileDevices
} {
  const currentSnapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const refresh = useCallback(
    (options?: RefreshPairedMobileDevicesOptions) => refreshPairedMobileDevices(options),
    []
  )

  useEffect(() => {
    if (!enabled || !refreshOnMount || currentSnapshot.loaded || currentSnapshot.loading) {
      return
    }
    void refreshPairedMobileDevices().catch(() => {
      // Callers that need visible error handling perform explicit refreshes.
    })
  }, [currentSnapshot.loaded, currentSnapshot.loading, enabled, refreshOnMount])

  // Register recovery while mounted because loaded-gated effects cannot retry failed loads without looping.
  useEffect(() => {
    if (!enabled) {
      return
    }
    return addRecoveryConsumer()
  }, [enabled])

  return {
    ...currentSnapshot,
    hasPairedDevice: currentSnapshot.devices.length > 0,
    refresh
  }
}
