// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MobilePairedDevicesSection } from './MobilePairedDevicesSection'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('asks before revoking a paired phone and revokes only on yes', () => {
  const onRevokeDevice = vi.fn()
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  render(
    <MobilePairedDevicesSection
      devices={[{ deviceId: 'phone-1', name: 'Test iPhone', pairedAt: 1, lastSeenAt: 2 }]}
      hasQrCode={false}
      onRevokeDevice={onRevokeDevice}
    />
  )
  const revoke = screen.getByRole('button', { name: 'Revoke Test iPhone' })

  fireEvent.click(revoke)
  expect(confirm).toHaveBeenCalledWith(
    'Revoke Test iPhone? It is disconnected at once and has to pair again to reconnect.'
  )
  expect(onRevokeDevice).not.toHaveBeenCalled()

  confirm.mockReturnValue(true)
  fireEvent.click(revoke)
  expect(onRevokeDevice).toHaveBeenCalledExactlyOnceWith('phone-1')
})
