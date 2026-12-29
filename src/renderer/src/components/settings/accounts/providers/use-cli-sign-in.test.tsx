// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { ProviderRateLimits } from '../../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { CopilotAccountsSection, copilotStatuses } from './CopilotAccountsSection'
import { CursorAccountsSection, cursorStatuses } from './CursorAccountsSection'
import { GrokAccountsSection, signInStatuses } from './GrokAccountsSection'

type Provider = 'copilot' | 'cursor' | 'grok'

const PROVIDERS = {
  copilot: {
    Section: CopilotAccountsSection,
    cache: copilotStatuses,
    refresh: 'refreshCopilotRateLimits',
    identity: 'login'
  },
  cursor: {
    Section: CursorAccountsSection,
    cache: cursorStatuses,
    refresh: 'refreshCursorRateLimits',
    identity: 'email'
  },
  grok: {
    Section: GrokAccountsSection,
    cache: signInStatuses,
    refresh: 'refreshGrokRateLimits',
    identity: 'email'
  }
} as const

const window30 = { windowMinutes: 1, resetsAt: null, resetDescription: null }

/** How each provider's readings say whose they are; Cursor's don't. */
const namedAs: Record<Provider, (who: string) => ProviderRateLimits['usageMetadata']> = {
  copilot: (who) => ({ authProvenance: `github.com:${who}` }),
  cursor: () => undefined,
  grok: (who) => ({ account: { id: null, email: who } })
}

/** One account's usage: Copilot counts what is left, the others what is used, so 30 used stays 30. */
function usage(
  provider: Provider,
  percent: number,
  updatedAt: number,
  who?: string
): ProviderRateLimits {
  const usedPercent = provider === 'copilot' ? 100 - percent : percent
  return {
    provider,
    session: null,
    weekly: provider === 'grok' ? { ...window30, usedPercent } : null,
    monthly: provider === 'cursor' ? { ...window30, usedPercent } : null,
    buckets: provider === 'copilot' ? [{ ...window30, name: 'Chat', usedPercent }] : [],
    updatedAt,
    error: null,
    status: 'ok',
    ...(who ? { planType: `${who} usage plan`, usageMetadata: namedAs[provider](who) } : {})
  }
}

function setUsage(...[provider, ...reading]: Parameters<typeof usage>): void {
  const { rateLimits } = useAppStore.getState()
  useAppStore.setState({ rateLimits: { ...rateLimits, [provider]: usage(provider, ...reading) } })
}

const initialState = useAppStore.getState()
const getStatus = vi.fn<() => Promise<Record<string, unknown>>>()

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  getStatus.mockReset()
  vi.stubGlobal('api', {
    copilotAccounts: { getStatus },
    cursorAccounts: { getStatus },
    grokAccounts: { getStatus }
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useAppStore.setState(initialState, true)
})

describe.each(['copilot', 'cursor', 'grok'] as const)('%s sign-in and usage', (provider) => {
  const { Section, cache, identity, refresh } = PROVIDERS[provider]
  const signedIn = (who: string) => ({
    signedIn: true,
    [identity]: who,
    host: 'github.com',
    planType: `${who} plan`,
    tokenFresh: true,
    error: null
  })
  const signedOut = { signedIn: false, [identity]: null, error: null }
  const shows = (text: RegExp): boolean => screen.queryAllByText(text).length > 0
  /** Bars stand in for usage that is on its way, and the button that asks for it is busy. */
  const awaitsUsage = (): boolean => {
    const bars = document.querySelectorAll('[data-slot="skeleton"]').length > 0
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Refresh usage' }).disabled).toBe(
      bars
    )
    return bars
  }
  const refreshUsage = vi.fn<() => Promise<void>>()
  /** Opens the page while `who` is signed in, as far as the CLI knows. */
  const visit = async (status: Record<string, unknown>) => {
    getStatus.mockResolvedValue(status)
    const view = render(<Section host="local" />)
    await act(async () => {})
    return view
  }

  beforeEach(() => {
    cache.entries.clear()
    refreshUsage.mockReset().mockResolvedValue()
    useAppStore.setState({ [refresh]: refreshUsage })
  })

  it('never puts a new account\u2019s usage beside the account read before it', async () => {
    setUsage(provider, 30, 1)
    getStatus.mockResolvedValueOnce(signedIn('first'))
    const view = render(<Section host="local" />)
    await act(async () => {})
    expect([shows(/first/), shows(/^30%/)]).toEqual([true, true])

    const second = Promise.withResolvers<Record<string, unknown>>()
    getStatus.mockReturnValue(second.promise)
    act(() => setUsage(provider, 70, 2))
    expect([shows(/first/), shows(/^30%/), shows(/^70%/)]).toEqual([true, true, false])
    // Coming back meanwhile shows the same pair.
    view.unmount()
    render(<Section host="local" />)
    expect([shows(/first/), shows(/^30%/), shows(/^70%/)]).toEqual([true, true, false])

    await act(async () => second.resolve(signedIn('second')))
    expect([shows(/first/), shows(/^30%/)]).toEqual([false, false])
    expect([shows(/second/), shows(/^70%/)]).toEqual([true, true])
  })

  it('forgets the account when the sign-in can no longer be read', async () => {
    setUsage(provider, 30, 1)
    getStatus.mockResolvedValueOnce(signedIn('first'))
    const view = render(<Section host="local" />)
    await act(async () => {})
    getStatus.mockRejectedValueOnce(new Error('keychain locked'))
    await act(async () => setUsage(provider, 70, 2))
    // Cursor and Grok say so in the person's words and keep the reason behind Details.
    const said =
      provider === 'copilot' ? /keychain locked/ : /^Couldn’t load (Cursor|Grok) sign-in$/
    expect([shows(/first/), shows(said), shows(/^70%/)]).toEqual([false, true, true])
    expect(shows(/keychain locked/)).toBe(provider === 'copilot')

    getStatus.mockReturnValueOnce(new Promise(() => {}))
    view.unmount()
    render(<Section host="local" />)
    expect(shows(/first/)).toBe(false)
  })

  it.runIf(provider !== 'copilot')(
    'reads a sign-in that failed again from one control in the sign-in line\u2019s place',
    async () => {
      getStatus.mockRejectedValueOnce(new Error('keychain locked'))
      render(<Section host="local" />)
      await act(async () => {})
      // Who is signed in isn't known, so it neither says nobody is nor offers a second way to retry.
      expect(shows(/^(Not signed in to Grok CLI|No Cursor sign-in found on this computer)$/)).toBe(
        false
      )
      expect(screen.queryByRole('button', { name: 'Refresh usage' })).toBeNull()

      getStatus.mockResolvedValueOnce(signedIn('second'))
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      await act(async () => {})
      // The sign-in itself is read again, not only the usage.
      expect([getStatus.mock.calls.length, refreshUsage.mock.calls.length]).toEqual([2, 0])
      expect(shows(/second/)).toBe(true)
      expect(screen.getByRole('button', { name: 'Refresh usage' })).toBeTruthy()
    }
  )

  it('leaves out the last account\u2019s usage and plan until the new one\u2019s arrive', async () => {
    setUsage(provider, 30, 1, 'first')
    const view = await visit(signedIn('first'))
    expect([shows(/first/), shows(/^30%/), awaitsUsage()]).toEqual([true, true, false])
    view.unmount()
    expect(refreshUsage).not.toHaveBeenCalled()

    // Another account signs in outside Knotport, and only the sign-in is new when the page opens.
    const refreshed = Promise.withResolvers<void>()
    refreshUsage.mockReturnValue(refreshed.promise)
    await visit({ ...signedIn('second'), planType: null })
    expect([shows(/second/), shows(/first/), shows(/^30%/)]).toEqual([true, false, false])
    expect(awaitsUsage()).toBe(true)

    // Its sign-in is read again for the new usage, and the room stays kept meanwhile.
    const checked = Promise.withResolvers<Record<string, unknown>>()
    getStatus.mockReturnValue(checked.promise)
    await act(async () => {
      setUsage(provider, 70, 2, 'second')
      refreshed.resolve()
    })
    expect([shows(/^30%/), shows(/^70%/), awaitsUsage()]).toEqual([false, false, true])
    await act(async () => checked.resolve({ ...signedIn('second'), planType: null }))
    expect([shows(/second/), shows(/first/)]).toEqual([true, false])
    expect([shows(/^30%/), shows(/^70%/), awaitsUsage()]).toEqual([false, true, false])
    expect(shows(/^second usage plan$/)).toBe(provider === 'copilot')
    expect(refreshUsage).toHaveBeenCalledTimes(1)
  })

  it('never brings the last account\u2019s usage back when the new one\u2019s can\u2019t be read', async () => {
    setUsage(provider, 30, 1, 'first')
    ;(await visit(signedIn('first'))).unmount()

    // A failed read leaves the old usage on record, marked with the failure.
    refreshUsage.mockImplementation(async () => {
      const failed = { ...usage(provider, 30, 1, 'first'), error: 'offline', status: 'error' }
      const { rateLimits } = useAppStore.getState()
      useAppStore.setState({ rateLimits: { ...rateLimits, [provider]: failed } })
    })
    for (const visits of [1, 2]) {
      const view = await visit(signedIn('second'))
      expect([shows(/second/), shows(/first/), shows(/^30%/)]).toEqual([true, false, false])
      expect(awaitsUsage()).toBe(false)
      // Once a visit, however often the sign-in is read.
      expect(refreshUsage).toHaveBeenCalledTimes(visits)
      view.unmount()
    }

    // It is still the first account's, should that one sign in again.
    await visit(signedIn('first'))
    expect([shows(/first/), shows(/^30%/)]).toEqual([true, true])
    expect(refreshUsage).toHaveBeenCalledTimes(2)
  })

  it('knows another account\u2019s usage on the first visit when the usage names it', async () => {
    refreshUsage.mockReturnValue(new Promise(() => {}))
    setUsage(provider, 30, 1, 'first')
    await visit(signedIn('second'))
    const named = provider !== 'cursor'
    expect([shows(/second/), shows(/^30%/), awaitsUsage()]).toEqual([true, !named, named])
  })

  it('leaves usage out once its account has signed out, and asks for none', async () => {
    setUsage(provider, 30, 1, 'first')
    ;(await visit(signedIn('first'))).unmount()
    await visit(signedOut)
    expect([shows(/first/), shows(/^30%/), awaitsUsage()]).toEqual([false, false, false])
    expect(refreshUsage).not.toHaveBeenCalled()
  })

  it('keeps the server\u2019s usage in the web client, which can\u2019t read the sign-in', async () => {
    vi.stubGlobal('__KNOTPORT_WEB_CLIENT__', true)
    setUsage(provider, 30, 1, 'first')
    await visit(signedOut)
    expect(shows(/^30%/)).toBe(true)
    expect(refreshUsage).not.toHaveBeenCalled()
  })

  it('asks for no usage when it is turned off', async () => {
    setUsage(provider, 30, 0, 'first')
    ;(await visit(signedIn('first'))).unmount()
    await visit(signedIn('second'))
    expect(refreshUsage).not.toHaveBeenCalled()
  })
})
