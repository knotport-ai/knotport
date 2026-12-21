// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n, setRendererUiLanguage } from '@/i18n/i18n'
import zh from '@/i18n/locales/zh.json'
import { useAppStore } from '@/store'
import type {
  GatewayServiceAccount,
  GatewayServiceAccountResult
} from '../../../../shared/gateway/gateway-service-account'
import { MobileGatewayServiceView } from './MobileGatewayServiceView'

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
  priceLabel: ''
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
  suspended: false
}

const initial = useAppStore.getState()
let openUrl: ReturnType<typeof vi.fn>

function show({
  signedIn = true,
  saved = null as string | null,
  answer = { ok: true, account } as GatewayServiceAccountResult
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
  const gatewayServiceAccount = vi.fn(async () => answer)
  openUrl = vi.fn(async () => undefined)
  vi.stubGlobal('api', {
    mobile: {
      gatewayServiceAccount,
      getRelayStatus: async () => ({ status: 'standby' as const }),
      onRelayStatusChanged: () => () => {}
    },
    shell: { openUrl }
  })
  const onChanged = vi.fn()
  render(<MobileGatewayServiceView onBack={() => {}} onChanged={onChanged} />)
  return { updateSettings, gatewayServiceAccount, onChanged }
}

beforeEach(() => setRendererUiLanguage('en'))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(initial, true)
})

describe('gateway service', () => {
  it('turns on with one click, with no address to type, and then shows the plan and what is used', async () => {
    const { updateSettings, gatewayServiceAccount, onChanged } = show()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(gatewayServiceAccount).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith({ mobileGatewayServiceUrl: 'knotport' })
    )
    expect(onChanged).toHaveBeenCalledWith('on')
    expect(await screen.findByText('Free plan')).toBeDefined()
    expect(screen.getByText('512 MB of 2 GB used this month')).toBeDefined()
    expect(screen.getByText('1 of 2')).toBeDefined()
    expect(screen.getByText('20 GB a month · files up to 25 MB · 5 computers')).toBeDefined()
    expect(screen.getByText(/Paid plans aren’t on sale yet/)).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Upgrade' })).toBeNull()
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
    expect(await screen.findByText(/This month’s data is used up/)).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade' }))
    expect(openUrl).toHaveBeenCalledWith('https://example.com/upgrade')
  })

  it('asks a signed-out person to sign in instead of turning on something that cannot work', () => {
    const { updateSettings } = show({ signedIn: false })
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Sign in to turn on' })).toBeDefined()
    expect(updateSettings).not.toHaveBeenCalled()
  })

  it('lets the person retry when the plan cannot be loaded, and turn the service off', async () => {
    const { updateSettings, gatewayServiceAccount, onChanged } = show({
      saved: 'knotport',
      answer: { ok: false, reason: 'unreachable' }
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(gatewayServiceAccount).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith({ mobileGatewayServiceUrl: null })
    )
    expect(onChanged).toHaveBeenCalledWith('off')
  })

  it('keeps a service at another address behind a link, and refuses what is not an address', async () => {
    const { updateSettings } = show()
    fireEvent.click(screen.getByRole('button', { name: 'Use another service address' }))
    const field = screen.getByRole('textbox', { name: 'Service address' })
    fireEvent.change(field, { target: { value: 'not an address' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(await screen.findByRole('alert')).toBeDefined()
    expect(updateSettings).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: 'gateway.example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith({
        mobileGatewayServiceUrl: 'https://gateway.example.com'
      })
    )
  })

  it('reads in Chinese', async () => {
    i18n.addResourceBundle('zh', 'translation', zh)
    await setRendererUiLanguage('zh')
    show({ saved: 'knotport' })
    expect(await screen.findByText('Free 套餐')).toBeDefined()
    expect(screen.getByText('本月已用 512 MB，共 2 GB')).toBeDefined()
    expect(screen.getByRole('button', { name: '关闭' })).toBeDefined()
  })
})
