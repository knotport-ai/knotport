// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { MobilePairedDevicesSection } from '../../settings/mobile/pairing/MobilePairedDevicesSection'
import { useMobilePanePairedDevices } from '../../settings/mobile/use-mobile-pane-paired-devices'
import { PhonePairedDevicesTab } from '../popover/PhonePairedDevicesTab'
import {
  refreshPairedMobileDevices,
  usePairedMobileDevices,
  type PairedMobileDevice
} from '../paired-mobile-devices'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() } }))

const phone: PairedMobileDevice = {
  deviceId: 'phone-1',
  name: 'Test iPhone',
  pairedAt: Date.UTC(2026, 11, 1),
  lastSeenAt: 0
}

beforeEach(() => {
  vi.mocked(toast.error).mockClear()
  vi.stubGlobal('api', {
    mobile: {
      getRelayStatus: async () => ({ status: 'offline' as const }),
      onRelayStatusChanged: () => () => {}
    }
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const spoken = (text: string): HTMLElement[] =>
  screen.queryAllByText(text).filter((node) => node.closest('[aria-hidden]') === null)

function settings(props: Partial<Parameters<typeof MobilePairedDevicesSection>[0]>) {
  return (
    <MobilePairedDevicesSection
      devices={[]}
      hasQrCode={false}
      onRevokeDevice={() => {}}
      {...props}
    />
  )
}

function popover(props: Partial<Parameters<typeof PhonePairedDevicesTab>[0]>) {
  return (
    <PhonePairedDevicesTab
      devices={[]}
      loaded
      revokingDeviceIds={[]}
      onRevoke={() => {}}
      onTaskAccessChange={() => {}}
      footer={null}
      {...props}
    />
  )
}

it('says once, in plain words, that the phones on screen could not be read again', () => {
  // A failed read keeps the store's list as it was, so every render shows the same one.
  const shown = [phone]
  const view = render(settings({ devices: shown }))
  expect(toast.error).not.toHaveBeenCalled()

  view.rerender(settings({ devices: shown, loadError: true }))
  view.rerender(settings({ devices: shown, loadError: true }))
  expect(screen.getByText('Test iPhone')).toBeTruthy()
  expect(toast.error).toHaveBeenCalledExactlyOnceWith('Couldn’t load paired phones', {
    id: 'paired-phones-load-failed'
  })
  // The list stays as it was, with no failed state of its own and no second way to read it again.
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
})

it('says it in the phone popover too when its list could not be read again', () => {
  render(popover({ devices: [phone], loadError: true }))
  expect(screen.getByText('Test iPhone')).toBeTruthy()
  expect(toast.error).toHaveBeenCalledExactlyOnceWith('Couldn’t load paired phones', {
    id: 'paired-phones-load-failed'
  })
})

it('stands the failure in for the list where no phone was read, with one way to try again', () => {
  const onRetry = vi.fn()
  render(settings({ loadError: true, onRetry }))
  expect(screen.getByRole('status').textContent).toBe('Couldn’t load paired phones')
  // The unseen copy that holds the placeholder's height says nothing to anyone.
  expect(spoken('No devices paired yet.')).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(onRetry).toHaveBeenCalledOnce()
  expect(toast.error).not.toHaveBeenCalled()

  cleanup()
  render(popover({ loadError: true, onRetry }))
  expect(screen.getByRole('status').textContent).toBe('Couldn’t load paired phones')
  expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
  expect(spoken('No phones are paired with this computer yet.')).toHaveLength(0)
  expect(toast.error).not.toHaveBeenCalled()
})

/** The Settings section wired to the paired-phones store as the Mobile page wires it. */
function SettingsPhones(): React.JSX.Element {
  const paired = useMobilePanePairedDevices()
  return settings({
    devices: paired.devices,
    loadError: paired.devicesLoadError,
    onRetry: paired.retryLoadDevices
  })
}

/** The popover's list wired to the same store. */
function PopoverPhones(): React.JSX.Element {
  const { devices, error } = usePairedMobileDevices({ refreshOnMount: false })
  return popover({ devices, loadError: error })
}

it('says a failing streak once across dismissal and remounts, and again after a read succeeds', async () => {
  const listDevices = vi.fn()
  vi.stubGlobal('api', {
    mobile: {
      getRelayStatus: async () => ({ status: 'offline' as const }),
      onRelayStatusChanged: () => () => {},
      onDevicesChanged: () => () => {},
      listDevices
    }
  })
  const read = async (answer: 'phones' | 'refused'): Promise<void> => {
    if (answer === 'phones') {
      listDevices.mockResolvedValueOnce({ devices: [phone] })
    } else {
      listDevices.mockRejectedValueOnce(new Error('relay busy'))
    }
    await act(() =>
      refreshPairedMobileDevices({ force: true }).then(
        () => undefined,
        () => undefined
      )
    )
  }

  const section = render(<SettingsPhones />)
  await read('phones')
  expect(screen.getByText('Test iPhone')).toBeTruthy()
  await read('refused')
  expect(toast.error).toHaveBeenCalledOnce()

  // Dismissed, and the next read fails too: the same streak, so nothing is said again.
  toast.dismiss('paired-phones-load-failed')
  await read('refused')
  expect(toast.error).toHaveBeenCalledOnce()

  // Reopening the section, or opening the popover, reads nothing and says nothing new.
  section.unmount()
  render(<SettingsPhones />)
  render(<PopoverPhones />)
  expect(screen.getAllByText('Test iPhone')).toHaveLength(2)
  expect(toast.error).toHaveBeenCalledOnce()
  expect(listDevices).toHaveBeenCalledTimes(3)

  // A read that succeeds ends the streak, so the next failure is said again.
  await read('phones')
  expect(toast.error).toHaveBeenCalledOnce()
  await read('refused')
  expect(toast.error).toHaveBeenCalledTimes(2)
  expect(toast.error).toHaveBeenLastCalledWith('Couldn’t load paired phones', {
    id: 'paired-phones-load-failed'
  })
})
