// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MobileGatewayPanel } from './MobileGatewayPanel'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('keeps custom linking available and separates reconnecting from offline enrollment', async () => {
  const initial = {
    ok: true,
    publicRelayConfigured: false,
    publicAccess: false,
    offlineAlertsEnrolled: false,
    link: null
  }
  const linked = {
    ...initial,
    offlineAlertsEnrolled: true,
    link: {
      open: false,
      connected: false,
      url: 'wss://gateway.example.com',
      relayLabel: 'My gateway',
      phones: 0
    }
  }
  const gatewayLink = vi.fn().mockResolvedValueOnce(initial).mockResolvedValue(linked)
  vi.stubGlobal('api', { mobile: { gatewayLink, onCloudGatewayInstallStep: () => () => {} } })
  const changed = vi.fn()
  render(<MobileGatewayPanel onChanged={changed} />)
  expect(await screen.findByText(/No public relay is configured/)).toBeTruthy()
  expect(screen.queryByRole('switch')).toBeNull()
  expect(screen.getByText('Offline alerts are not enrolled.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Use a link code' }))
  fireEvent.change(screen.getByLabelText('Link code'), { target: { value: 'fixture' } })
  fireEvent.click(screen.getByRole('button', { name: 'Link' }))
  expect(await screen.findByText('Not connected. Reconnecting…')).toBeTruthy()
  expect(screen.queryByText('Connected to your cloud gateway.')).toBeNull()
  expect(screen.getByText('Offline alerts are enrolled.')).toBeTruthy()
  expect(gatewayLink).toHaveBeenCalledWith({ action: 'join', code: 'fixture' })
  expect(changed).toHaveBeenCalledTimes(1)
})
