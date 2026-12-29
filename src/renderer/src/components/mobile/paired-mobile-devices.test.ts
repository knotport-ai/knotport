// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  refreshPairedMobileDevices,
  replacePairedMobileDevices,
  usePairedMobileDevices
} from './paired-mobile-devices'

const listDevices = vi.fn()
let devicesChanged: () => void = () => {}
let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.useFakeTimers()
  listDevices.mockReset()
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('api', {
    mobile: {
      listDevices,
      onDevicesChanged: (listener: () => void) => {
        devicesChanged = listener
        return () => {}
      }
    }
  })
  replacePairedMobileDevices([])
  // A mounted view keeps the devices-changed and reconnect reads listening.
  renderHook(() => usePairedMobileDevices({ refreshOnMount: false }))
})

afterEach(() => {
  cleanup()
  logged.mockRestore()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** Lets the devices-changed push start its read, then lets every read settle. */
async function afterPush(): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(150))
}

function deferred(): { promise: Promise<never>; reject: (error: Error) => void } {
  let reject: (error: Error) => void = () => {}
  const promise = new Promise<never>((_resolve, rejectPromise) => {
    reject = rejectPromise
  })
  return { promise, reject }
}

it('says once why a read after a devices-changed push failed', async () => {
  const reason = new Error('relay busy')
  listDevices.mockRejectedValueOnce(reason)
  devicesChanged()
  await afterPush()
  expect(logged).toHaveBeenCalledExactlyOnceWith('mobile.listDevices failed', reason)
})

it('says why a read on reconnect failed, and leaves a direct read to its caller', async () => {
  listDevices.mockRejectedValueOnce(new Error('offline'))
  await expect(refreshPairedMobileDevices({ force: true })).rejects.toThrow('offline')
  expect(logged).not.toHaveBeenCalled()

  const reason = new Error('still offline')
  listDevices.mockRejectedValueOnce(reason)
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
  })
  expect(logged).toHaveBeenCalledExactlyOnceWith('mobile.listDevices failed', reason)
})

it('leaves the failure to a caller that joins a read after a push', async () => {
  const read = deferred()
  listDevices.mockReturnValueOnce(read.promise)
  devicesChanged()
  await afterPush()
  const joined = refreshPairedMobileDevices()
  read.reject(new Error('relay busy'))
  await expect(joined).rejects.toThrow('relay busy')
  expect(logged).not.toHaveBeenCalled()
})

it('leaves the failure to a caller whose read a push replaced', async () => {
  const direct = deferred()
  const pushed = deferred()
  listDevices.mockReturnValueOnce(direct.promise).mockReturnValueOnce(pushed.promise)
  const replaced = refreshPairedMobileDevices({ force: true })
  devicesChanged()
  await afterPush()
  direct.reject(new Error('first read'))
  pushed.reject(new Error('relay busy'))
  await expect(replaced).rejects.toThrow('relay busy')
  expect(logged).not.toHaveBeenCalled()
})
