// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n, setRendererUiLanguage } from '@/i18n/i18n'
import zh from '@/i18n/locales/zh.json'
import { useAppStore } from '@/store'
import type {
  GatewayAllowanceRequestResult,
  GatewayServiceAccount,
  GatewayServiceAccountResult
} from '../../../../shared/gateway/gateway-service-account'
import { resetGatewayAccountForTests } from './gateway-service-account-store'
import type { MobileGatewayStatus } from './mobile-gateway-status'
import { MobileCloudGatewayManager } from './MobileCloudGatewayManager'
import { resetGatewayAvailabilityForTests } from './use-gateway-service-availability'

const GIB = 1024 ** 3
const MIB = 1024 ** 2
const plan = (id: string, name: string, gb: number, file: number, computers: number) => ({
  id,
  name,
  monthlyBytes: gb * GIB,
  rateBytesPerSec: 512 * 1024,
  maxComputers: computers,
  maxPhonesPerComputer: 4,
  maxFileBytes: file * MIB,
  paid: id !== 'free',
  priceLabel: '',
  listed: true
})
const plans = [
  plan('free', 'Free', 2, 5, 2),
  plan('plus', 'Plus', 20, 25, 5),
  plan('pro', 'Pro', 100, 50, 10)
]
const account: GatewayServiceAccount = {
  plan: plans[0],
  plans,
  upgradeUrl: null,
  quotaState: 'ok',
  monthUsedBytes: 512 * MIB,
  computers: 1,
  degraded: false,
  suspended: false,
  moreRequest: null,
  canRequestMore: false,
  planExpiresAt: null,
  computerLimitReached: false
}

const initial = useAppStore.getState()
let openUrl: ReturnType<typeof vi.fn>

const status: MobileGatewayStatus = {
  ok: true,
  link: null,
  publicAccess: false,
  publicRelayConfigured: false,
  offlineAlertsEnrolled: false,
  publicUrl: null,
  former: []
}

function show({
  signedIn = true,
  saved = null,
  answer = { ok: true, account },
  requested = { ok: false, reason: 'unreachable' }
}: {
  signedIn?: boolean
  saved?: string | null
  answer?: GatewayServiceAccountResult
  requested?: GatewayAllowanceRequestResult
} = {}) {
  const updateSettings = vi.fn(async (updates: { mobileGatewayServiceUrl?: string | null }) => {
    useAppStore.setState((state) => ({
      settings: { ...state.settings!, mobileGatewayServiceUrl: updates.mobileGatewayServiceUrl }
    }))
  })
  useAppStore.setState({
    settings: { ...initial.settings, mobileGatewayServiceUrl: saved } as never,
    knotportProfileAuthStatus: {
      state: signedIn ? 'connected' : 'signed-out',
      configured: true
    } as never,
    updateSettings: updateSettings as never
  })
  const gatewayServiceAccount = vi.fn(async (_args?: { trying: 'knotport' }) => answer)
  const requestGatewayAllowance = vi.fn(async () => requested)
  const setGatewayServiceKey = vi.fn(async ({ key }: { key: string | null }) => ({
    saved: true,
    hasKey: key !== null
  }))
  openUrl = vi.fn(async () => undefined)
  vi.stubGlobal('api', {
    mobile: {
      gatewayServiceAccount,
      requestGatewayAllowance,
      gatewayServiceAvailability: async () => 'available',
      setGatewayServiceKey,
      hasGatewayServiceKey: async () => ({ hasKey: false }),
      getRelayStatus: async () => ({ status: 'standby' as const }),
      onRelayStatusChanged: () => () => {}
    },
    shell: { openUrl }
  })
  render(
    <MobileCloudGatewayManager
      status={status}
      busy={false}
      onBusyChange={() => {}}
      onStatus={() => {}}
      trigger={<button type="button">Open</button>}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Open' }))
  return { updateSettings, gatewayServiceAccount, requestGatewayAllowance, setGatewayServiceKey }
}

async function openPlan(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: /^Knotport Gateway/ }))
}

beforeEach(() => setRendererUiLanguage('en'))
afterEach(() => {
  cleanup()
  resetGatewayAccountForTests()
  resetGatewayAvailabilityForTests()
  vi.unstubAllGlobals()
  useAppStore.setState(initial, true)
})

describe('gateway service', () => {
  it('turns on once the gateway has answered, then shows the plan and who has to pair again', async () => {
    const { updateSettings, gatewayServiceAccount } = show()
    await openPlan()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(gatewayServiceAccount).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith({ mobileGatewayServiceUrl: 'knotport' })
    )
    expect(gatewayServiceAccount.mock.calls[0]).toEqual([{ trying: 'knotport' }])
    expect(await screen.findByText('Free plan')).toBeDefined()
    expect(
      screen.getByText(/Phones paired before turning this on stay on the same network/)
    ).toBeDefined()
    expect(screen.getByText('512 MB of 2 GB used this month')).toBeDefined()
    expect(screen.getByText('1 of 2')).toBeDefined()
    expect(screen.getByText(/^Resets /)).toBeDefined()
    expect(screen.queryByText(/20 GB a month/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Upgrade' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Request more' })).toBeNull()
  })

  it.each([
    ['not-available', /isn’t available yet/],
    ['offline', /can’t reach Knotport/],
    ['unreachable', /isn’t responding/]
  ] as const)('saves nothing when turning on meets %s', async (reason, message) => {
    const { updateSettings } = show({ answer: { ok: false, reason } })
    await openPlan()
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(message)
    expect(updateSettings).not.toHaveBeenCalled()
  })

  it('turns off beside the row, not inside it, and turns back on from the note', async () => {
    const { updateSettings } = show({ saved: 'knotport' })
    const row = await screen.findByTestId('gateway-service-row')
    expect(row.querySelector('button button')).toBeNull()
    expect(await within(row).findByText('Free plan · 512 MB of 2 GB this month')).toBeDefined()
    fireEvent.click(within(row).getByRole('button', { name: 'Turn off' }))
    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith({ mobileGatewayServiceUrl: null })
    )
    expect((await screen.findByRole('status')).textContent).toContain('Knotport Gateway is off')
    fireEvent.click(screen.getByRole('button', { name: 'Turn back on' }))
    await waitFor(() =>
      expect(updateSettings).toHaveBeenLastCalledWith({ mobileGatewayServiceUrl: 'knotport' })
    )
  })

  it('sits above the Pair phone popover on an opaque surface', () => {
    show()
    const { className } = screen.getByRole('dialog')
    expect(className).toContain('z-[61]')
    expect(className).toContain('bg-floating-surface')
  })

  it('leaves only Turn off while the gateway has not opened', async () => {
    show({ saved: 'knotport', answer: { ok: false, reason: 'not-available' } })
    const row = await screen.findByTestId('gateway-service-row')
    expect(await within(row).findByText('Not available yet')).toBeDefined()
    expect(within(row).getAllByRole('button')).toHaveLength(1)
    expect(within(row).getByRole('button', { name: 'Turn off' })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    fireEvent.click(within(row).getByRole('button', { name: 'Turn off' }))
    await screen.findByText(/Knotport Gateway is off/)
    expect(screen.queryByRole('button', { name: 'Turn back on' })).toBeNull()
  })

  it('offers the upgrade where the service sells one, and says so when data runs out', async () => {
    show({
      saved: 'knotport',
      answer: {
        ok: true,
        account: {
          ...account,
          upgradeUrl: 'https://example.com/upgrade',
          quotaState: 'over',
          monthUsedBytes: 2 * GIB
        }
      }
    })
    await openPlan()
    expect(await screen.findByText(/This month’s data is used up/)).toBeDefined()
    expect(screen.getByText('Ready · Slowed')).toBeDefined()
    expect(screen.getByText('20 GB a month · 5 computers')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade' }))
    expect(openUrl).toHaveBeenCalledWith('https://example.com/upgrade')
  })

  it('asks a signed-out person to sign in instead of turning on something that cannot work', async () => {
    const { updateSettings } = show({ signedIn: false })
    await openPlan()
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Sign in to turn on' })).toBeDefined()
    expect(updateSettings).not.toHaveBeenCalled()
  })

  it('retries a plan that could not be loaded', async () => {
    const { gatewayServiceAccount } = show({
      saved: 'knotport',
      answer: { ok: false, reason: 'unreachable' }
    })
    await openPlan()
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(gatewayServiceAccount).toHaveBeenCalledTimes(2))
  })

  it('requires an operator kgk_ key for a self-hosted service address', async () => {
    const { updateSettings, setGatewayServiceKey } = show({ signedIn: false })
    fireEvent.click(await screen.findByRole('button', { name: 'Advanced' }))
    fireEvent.click(screen.getByRole('button', { name: /^Gateway service/ }))
    const addressField = screen.getByRole('textbox', { name: 'Service address' })
    const keyField = screen.getByLabelText('Gateway key')

    fireEvent.change(addressField, { target: { value: 'not an address' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(await screen.findByRole('alert')).toBeDefined()

    fireEvent.change(addressField, { target: { value: 'gateway.example.com' } })
    fireEvent.change(keyField, { target: { value: 'not-a-kgk-key' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect((await screen.findByRole('alert')).textContent).toContain('kgk_')
    expect(updateSettings).not.toHaveBeenCalled()

    fireEvent.change(keyField, { target: { value: 'kgk_operator_key_12345' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await waitFor(() =>
      expect(setGatewayServiceKey).toHaveBeenCalledWith({ key: 'kgk_operator_key_12345' })
    )
    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith({
        mobileGatewayServiceUrl: 'https://gateway.example.com'
      })
    )
  })

  it('tells a rejected key from a sign-out, and names other refusals', async () => {
    show({
      saved: 'https://gateway.example.com',
      answer: { ok: false, reason: 'gateway-unauthorized' }
    })
    fireEvent.click(await screen.findByRole('button', { name: /^Gateway service/ }))
    expect(
      await screen.findByText(/The gateway rejected this computer’s credentials/)
    ).toBeDefined()
    expect(screen.queryByText(/Sign in to your Knotport account/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Update key' }))
    expect(screen.getByLabelText('Gateway key')).toBeDefined()
    cleanup()
    resetGatewayAccountForTests()

    show({ saved: 'knotport', answer: { ok: false, reason: 'device-unconfirmed' } })
    await openPlan()
    expect(
      await screen.findByText(/Confirm this computer’s sign-in on your Knotport account/)
    ).toBeDefined()
    cleanup()
    resetGatewayAccountForTests()

    show({ saved: 'knotport', answer: { ok: false, reason: 'rate-limited' } })
    await openPlan()
    expect(await screen.findByText(/The gateway is busy right now/)).toBeDefined()
  })

  it('reads in Chinese', async () => {
    i18n.addResourceBundle('zh', 'translation', zh)
    await setRendererUiLanguage('zh')
    show({ saved: 'knotport' })
    const { service } = zh.components.mobile.gateways
    const row = await screen.findByTestId('gateway-service-row')
    fireEvent.click(within(row).getByRole('button', { name: new RegExp(service.knotportName) }))
    expect(await screen.findByText(service.planName.replace('{{plan}}', 'Free'))).toBeDefined()
    expect(screen.getByRole('button', { name: service.turnOff })).toBeDefined()
  })
})

describe('asking for more', () => {
  const open = async (
    changes: Partial<GatewayServiceAccount>,
    requested?: GatewayAllowanceRequestResult
  ) => {
    const calls = show({
      saved: 'knotport',
      answer: { ok: true, account: { ...account, ...changes } },
      requested
    })
    await openPlan()
    await screen.findByText('Free plan')
    return calls
  }
  const request = (state: 'pending' | 'declined') => ({
    status: state,
    requestedAt: Date.UTC(2026, 4, 12, 12),
    decidedAt: null,
    planId: 'free',
    usedBytes: GIB,
    computers: 1
  })

  it('sends one request and shows it as sent', async () => {
    const { requestGatewayAllowance } = await open(
      { canRequestMore: true },
      { ok: true, moreRequest: request('pending'), canRequestMore: false }
    )
    const button = screen.getByRole('button', { name: 'Request more' })
    expect(button.getAttribute('data-variant')).toBe('outline')
    fireEvent.click(button)
    expect(await screen.findByText('Request sent · May 12')).toBeDefined()
    expect(requestGatewayAllowance).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Request more' })).toBeNull()
  })

  it('presses the point at the computer limit the service reports', async () => {
    await open({ canRequestMore: true, computers: 2, computerLimitReached: true })
    expect(screen.getByText('2 of 2 · Plan limit reached')).toBeDefined()
    expect(screen.getByText('Your plan covers 2 computers.')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Request more' }).getAttribute('data-variant')).toBe(
      'default'
    )
  })

  it('does not infer the limit from the counts', async () => {
    await open({ canRequestMore: true, computers: 2 })
    expect(screen.getByText('2 of 2')).toBeDefined()
    expect(screen.queryByText(/Plan limit reached/)).toBeNull()
  })

  it('states a decline once and offers nothing the service does not', async () => {
    await open({ moreRequest: request('declined') })
    expect(screen.getByText('Your limit wasn’t changed.')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Request more' })).toBeNull()
  })

  it('stays quiet about used-up data while a request is pending', async () => {
    await open({ moreRequest: request('pending'), quotaState: 'over', monthUsedBytes: 2 * GIB })
    expect(screen.getByText('Request sent · May 12')).toBeDefined()
    expect(screen.queryByText(/This month’s data is used up/)).toBeNull()
  })

  it('says why a request was refused and reads the account again', async () => {
    const { gatewayServiceAccount } = await open(
      { canRequestMore: true },
      { ok: false, reason: 'cooldown' }
    )
    fireEvent.click(screen.getByRole('button', { name: 'Request more' }))
    expect((await screen.findByRole('alert')).textContent).toContain('answered recently')
    await waitFor(() => expect(gatewayServiceAccount).toHaveBeenCalledTimes(2))
  })
})
