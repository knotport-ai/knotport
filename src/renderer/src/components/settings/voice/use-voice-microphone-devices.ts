import { useCallback, useEffect, useRef, useState } from 'react'
import {
  listVoiceMicrophoneDevices,
  type VoiceMicrophoneDevice
} from '@/components/dictation/microphone-devices'
import { createAsyncCache, useCachedState } from '@/hooks/use-cached-async'
import { useMountedRef } from '@/hooks/useMountedRef'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'

function sameDeviceList(
  a: readonly VoiceMicrophoneDevice[],
  b: readonly VoiceMicrophoneDevice[]
): boolean {
  return (
    a.length === b.length &&
    a.every((device, index) => {
      const other = b[index]
      return device.deviceId === other?.deviceId && device.label === other.label
    })
  )
}

const NO_DEVICES: VoiceMicrophoneDevice[] = []

// Microphones belong to the computer in front of the user, whichever host is selected.
const MICROPHONE_SCAN_SCOPE = { host: LOCAL_EXECUTION_HOST_ID }

/** What the last scan found, so coming back to the page shows it at once. */
export const microphoneDeviceScans = createAsyncCache<VoiceMicrophoneDevice[]>()

/**
 * How this visit's latest scan went. `pending`: none has answered yet, so what is known is from an
 * earlier visit. `empty`: it found no microphone, which is also what a missing permission looks like.
 * `failed`: it could not look, which says nothing about what is there.
 */
export type VoiceMicrophoneScan =
  | { state: 'pending' | 'found' | 'empty' }
  /** `error` is null where there is no way to look at all. */
  | { state: 'failed'; error: unknown }

/** The live microphone list, rescanned on devicechange and whenever `rescanKey` changes. */
export function useVoiceMicrophoneDevices(rescanKey: unknown): {
  /** What the last scan that could look found, in this visit or an earlier one. */
  devices: VoiceMicrophoneDevice[]
  devicesKnown: boolean
  scan: VoiceMicrophoneScan
  refreshDevices: () => Promise<void>
} {
  const [devices, setDevices] = useCachedState(
    microphoneDeviceScans,
    MICROPHONE_SCAN_SCOPE,
    NO_DEVICES
  )
  const [scan, setScan] = useState<VoiceMicrophoneScan>({ state: 'pending' })
  const mountedRef = useMountedRef()
  // Bluetooth emits repeated devicechange events; reject stale enumeration results.
  const refreshGenerationRef = useRef(0)

  const refreshDevices = useCallback(async (): Promise<void> => {
    const generation = refreshGenerationRef.current + 1
    refreshGenerationRef.current = generation
    let next: VoiceMicrophoneDevice[] | null = null
    let failure: unknown = null
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      try {
        next = listVoiceMicrophoneDevices(await navigator.mediaDevices.enumerateDevices())
      } catch (error) {
        console.error('[voice] microphone list failed', error)
        failure = error
      }
    } else {
      // A failed scan with no error to say why: the log says it.
      console.error('[voice] microphone list failed: no way to list devices here')
    }
    if (!mountedRef.current || refreshGenerationRef.current !== generation) {
      return
    }
    if (!next) {
      // The last list stays: nothing says those microphones are gone.
      setScan({ state: 'failed', error: failure })
      return
    }
    const found = next
    setDevices((current) => (sameDeviceList(current, found) ? current : found))
    setScan({ state: found.length > 0 ? 'found' : 'empty' })
  }, [mountedRef, setDevices])

  useEffect(() => {
    void refreshDevices()
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) {
      return
    }
    const handleDeviceChange = (): void => {
      void refreshDevices()
    }
    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange)
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange)
    }
  }, [refreshDevices, rescanKey])

  return { devices, devicesKnown: devices.length > 0, scan, refreshDevices }
}
