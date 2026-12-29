// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Profiler, type ReactNode } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { KnotportProfileAuthStatus } from '../../../../../shared/knotport-profiles/knotport-profiles'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { resetGatewayAccountForTests } from '../../mobile/gateway-service-account-store'
import { resetGatewayAvailabilityForTests } from '../../mobile/use-gateway-service-availability'
import { replacePairedMobileDevices } from '../../mobile/paired-mobile-devices'
import { TooltipProvider } from '../../ui/tooltip'
import { MobilePane } from './MobilePane'

vi.mock('../../mobile/MobileGatewayPanel', () => ({ MobileGatewayPanel: () => null }))

const initial = useAppStore.getState()
const MINUTE = 60_000
const LIFETIME = 10 * MINUTE

type Answer = Awaited<ReturnType<typeof window.api.mobile.getPairingQR>>
type Request = { args: { rotate?: boolean } | undefined; answer: (value: Answer) => Promise<void> }

const requests: Request[] = []
const resumed = new Set<() => void>()
const writeClipboardText = vi.fn(async () => {})
/** What every single update put on the page, even one that the next takes back at once. */
const updates: { pictures: string[]; copyable: boolean }[] = []

/** Runs what is due now, without letting any time pass. */
const settle = (): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(0))

const code = (name: string, expiresAt = Date.now() + LIFETIME): Answer => ({
  available: true,
  qrDataUrl: `data:image/png;base64,${name}`,
  qrSize: 178,
  pairingUrl: `knotport://pair?code=${name}`,
  endpoint: 'ws://192.0.2.12:7768',
  deviceId: `device-${name}`,
  connectionMode: 'local-only',
  expiresAt
})

function account(id: string): KnotportProfileAuthStatus {
  return {
    activeProfileId: 'profile',
    configured: true,
    state: 'connected',
    persistence: 'encrypted',
    cloud: {
      cloudProfileId: `cloud-${id}`,
      userId: `user-${id}`,
      email: `${id}@example.com`,
      linkedAt: 1
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-05-01T10:00:00Z') })
  requests.length = 0
  updates.length = 0
  resumed.clear()
  writeClipboardText.mockClear()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  )
  vi.stubGlobal('api', {
    mobile: {
      canPair: true,
      getPairingQR: (args: Request['args']) =>
        new Promise<Answer>((resolve) =>
          requests.push({
            args,
            answer: async (value) => {
              resolve(value)
              await settle()
            }
          })
        ),
      listNetworkInterfaces: async () => ({ interfaces: [{ name: 'en0', address: '192.0.2.12' }] }),
      gatewayLink: async () => ({ ok: false }),
      listDevices: async () => ({ devices: [] }),
      gatewayServiceAvailability: async () => 'not-available',
      gatewayServiceAccount: async () => ({ ok: false, reason: 'not-available' }),
      getRelayStatus: async () => ({ status: 'offline' }),
      onRelayStatusChanged: () => () => {},
      onDevicesChanged: () => () => {},
      getWindowsFirewallStatus: async () => ({ supported: false })
    },
    ui: {
      writeClipboardText,
      onSystemResumed: (callback: () => void) => {
        resumed.add(callback)
        return () => resumed.delete(callback)
      }
    }
  })
  replacePairedMobileDevices([])
  useAppStore.setState({
    settings: { ...getDefaultSettings('/fixture-home'), mobilePairingRoutePolicy: 'same-network' },
    knotportProfileAuthStatus: account('first')
  })
})

afterEach(() => {
  cleanup()
  resetGatewayAccountForTests()
  resetGatewayAvailabilityForTests()
  useAppStore.setState(initial, true)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const copy = (): HTMLElement =>
  screen.getByRole('button', { name: 'Copy pairing code', hidden: true })
const pictures = (): string[] =>
  screen
    .queryAllByRole('img', { name: 'QR Code for mobile pairing', hidden: true })
    .map((image) => image.getAttribute('src')?.split(',')[1] ?? '')
const generate = (): HTMLElement => screen.getByRole('button', { name: /generate/i, hidden: true })
const enlarge = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'QR Code for mobile pairing', hidden: true }))
}

/** Nothing on the page can be scanned or copied. */
function expectNoCode(name: string): void {
  expect(pictures()).toEqual([])
  expect(document.body.textContent).not.toContain(`code=${name}`)
  expect(copy()).toHaveProperty('disabled', true)
  fireEvent.click(copy())
  expect(writeClipboardText).not.toHaveBeenCalled()
}

function Page({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <Profiler
      id="page"
      onRender={() => {
        const button = screen.queryByRole('button', { name: 'Copy pairing code', hidden: true })
        updates.push({
          pictures: pictures(),
          copyable: button !== null && !button.hasAttribute('disabled')
        })
      }}
    >
      <TooltipProvider>{children}</TooltipProvider>
    </Profiler>
  )
}

async function openWithCode(): Promise<void> {
  render(<MobilePane />, { wrapper: Page })
  await settle()
  fireEvent.click(generate())
  await settle()
  await requests[0].answer(code('first'))
  expect(pictures()).toEqual(['first'])
}

describe('a pairing code that is replaced', () => {
  it('goes from the page and the large view before its replacement is asked for', async () => {
    await openWithCode()
    enlarge()
    expect(pictures()).toEqual(['first', 'first'])
    await act(() => vi.advanceTimersByTimeAsync(LIFETIME - MINUTE))
    expect(requests).toHaveLength(2)
    expectNoCode('first')
    // The large view waits for the new code instead of closing on whoever is about to scan it.
    expect(screen.getByRole('dialog')).toBeTruthy()
    await requests[1].answer(code('second'))
    expect(pictures()).toEqual(['second', 'second'])
  })

  it('goes at once when a new one is asked for by hand', async () => {
    await openWithCode()
    enlarge()
    fireEvent.click(generate())
    expectNoCode('first')
    await settle()
    expect(requests[1].args?.rotate).toBe(true)
    await requests[1].answer(code('second'))
    expect(pictures()).toEqual(['second', 'second'])
    fireEvent.click(copy())
    expect(writeClipboardText).toHaveBeenCalledWith('knotport://pair?code=second')
  })

  it('stays away, with its large view, when no replacement comes', async () => {
    await openWithCode()
    enlarge()
    fireEvent.click(generate())
    await settle()
    await requests[1].answer({ available: false, guidance: 'Not now' })
    expectNoCode('first')
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(generate())
    await settle()
    await requests[2].answer(code('third'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('leaves the button that asks for another one worded as it was', async () => {
    await openWithCode()
    const label = generate().getAttribute('aria-label') ?? generate().textContent
    await act(() => vi.advanceTimersByTimeAsync(LIFETIME - MINUTE))
    expect(generate().getAttribute('aria-label') ?? generate().textContent).toBe(label)
  })
})

describe('a pairing code that runs out', () => {
  it('goes when its time is up, even if the host had only the same code to give', async () => {
    await openWithCode()
    const expiresAt = Date.now() + LIFETIME
    await act(() => vi.advanceTimersByTimeAsync(LIFETIME - MINUTE))
    await requests[1].answer(code('first', expiresAt))
    expect(pictures()).toEqual(['first'])
    await act(() => vi.advanceTimersByTimeAsync(MINUTE - 1))
    // Asked for once, not over and over.
    expect(requests).toHaveLength(2)
    expect(pictures()).toEqual(['first'])
    await act(() => vi.advanceTimersByTimeAsync(1))
    expectNoCode('first')
  })

  it.each([
    ['the computer wakes', () => resumed.forEach((callback) => callback())],
    ['the window takes focus', () => fireEvent.focus(window)],
    ['the window is shown again', () => fireEvent(document, new Event('visibilitychange'))]
  ])('is gone as soon as %s', async (_when, comeBack) => {
    await openWithCode()
    enlarge()
    // The computer slept: time passed and no timer ran.
    vi.setSystemTime(Date.now() + LIFETIME)
    act(() => comeBack())
    expectNoCode('first')
    await settle()
    expect(requests).toHaveLength(2)
    await requests[1].answer(code('second'))
    expect(pictures()).toEqual(['second', 'second'])
  })

  it.each([
    ['copied', () => fireEvent.click(copy())],
    ['enlarged', enlarge]
  ])('is replaced instead of %s', async (_what, reach) => {
    await openWithCode()
    vi.setSystemTime(Date.now() + LIFETIME)
    reach()
    expect(writeClipboardText).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    expectNoCode('first')
    await settle()
    expect(requests).toHaveLength(2)
  })
})

describe('a pairing code that ran out on its way here', () => {
  /** Asks for another code and sleeps until the one it gets has expired. */
  async function sleepThroughAnswer(): Promise<void> {
    await openWithCode()
    enlarge()
    fireEvent.click(generate())
    await settle()
    updates.length = 0
    const late = code('late')
    vi.setSystemTime(Date.now() + LIFETIME)
    await requests[1].answer(late)
  }
  function expectNeverShown(): void {
    expect(updates.flatMap((update) => update.pictures)).toEqual([])
    expect(updates.filter((update) => update.copyable)).toEqual([])
    expectNoCode('late')
  }

  it('is never shown, large or small, nor open to copying, and a new one is asked for', async () => {
    await sleepThroughAnswer()
    expectNeverShown()
    expect(requests).toHaveLength(3)
    // The host has withdrawn the older code by now; doing it again could take a newer one.
    expect(requests[1].args?.rotate).toBe(true)
    expect(requests[2].args?.rotate).toBeUndefined()
    // Whoever has the large view open is still waiting for the same thing.
    expect(screen.getByRole('dialog')).toBeTruthy()
    await requests[2].answer(code('fresh'))
    expect(pictures()).toEqual(['fresh', 'fresh'])
    expect(copy()).toHaveProperty('disabled', false)
  })

  it('is given up, with a word about it, when the next one has expired as well', async () => {
    const failed = vi.spyOn(toast, 'error')
    await sleepThroughAnswer()
    await requests[2].answer(code('late', Date.now()))
    expectNeverShown()
    expect(failed).toHaveBeenCalledExactlyOnceWith('Failed to generate QR code')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(generate()).toHaveProperty('disabled', false)
    await act(() => vi.advanceTimersByTimeAsync(MINUTE))
    expect(requests).toHaveLength(3)
  })
})

describe('switching straight to another account', () => {
  const switchTo = (id: string): void =>
    act(() => useAppStore.setState({ knotportProfileAuthStatus: account(id) }))

  it('leaves nothing of the last account to scan or copy', async () => {
    await openWithCode()
    enlarge()
    switchTo('second')
    expectNoCode('first')
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(generate())
    await settle()
    // The last account's code is withdrawn, not handed on.
    expect(requests[1].args?.rotate).toBe(true)
    await requests[1].answer(code('second'))
    expect(pictures()).toEqual(['second'])
  })

  it('drops a code still on its way to the last account', async () => {
    render(<MobilePane />, { wrapper: Page })
    await settle()
    fireEvent.click(generate())
    await settle()
    switchTo('second')
    expect(generate()).toHaveProperty('disabled', false)
    await requests[0].answer(code('first'))
    expectNoCode('first')
    fireEvent.click(generate())
    await settle()
    await requests[1].answer(code('second'))
    expect(pictures()).toEqual(['second'])
  })

  it('keeps the code when the same account is only read again', async () => {
    await openWithCode()
    switchTo('first')
    expect(pictures()).toEqual(['first'])
  })
})
