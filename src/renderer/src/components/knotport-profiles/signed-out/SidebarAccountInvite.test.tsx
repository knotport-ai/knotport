// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { KnotportProfileAuthStatus } from '../../../../../shared/knotport-profiles/knotport-profiles'
import { SidebarAccountInvite } from './SidebarAccountInvite'
import { signedOutAccountReason } from './signed-out-account-state'

function authStatus(overrides: Partial<KnotportProfileAuthStatus> = {}): KnotportProfileAuthStatus {
  return {
    activeProfileId: 'work',
    configured: true,
    state: 'local',
    persistence: 'none',
    ...overrides
  }
}

const MANAGED_GATE: NonNullable<KnotportProfileAuthStatus['managedGate']> = {
  managed: true,
  blocked: false,
  offlineGraceHours: 72,
  source: 'macos-mdm'
}

function setAuth(
  status: KnotportProfileAuthStatus | null,
  connect = vi.fn(async () => null)
): ReturnType<typeof vi.fn> {
  act(() => {
    useAppStore.setState({
      connectCurrentKnotportProfile: connect,
      knotportProfileAuthStatus: status
    })
  })
  return connect
}

function card(): HTMLElement | null {
  return document.querySelector('[data-sidebar-account-invite="card"]')
}

function pill(): HTMLElement | null {
  return document.querySelector('[data-sidebar-account-invite="pill"]')
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('signedOutAccountReason', () => {
  it('invites signed-out and expired profiles only', () => {
    expect(signedOutAccountReason(authStatus())).toBe('sign-in')
    expect(signedOutAccountReason(authStatus({ state: 'reconnect-required' }))).toBe('reconnect')
    expect(signedOutAccountReason(authStatus({ state: 'connected' }))).toBeNull()
    expect(signedOutAccountReason(authStatus({ state: 'unconfigured' }))).toBeNull()
    expect(signedOutAccountReason(authStatus({ configured: false }))).toBeNull()
    expect(signedOutAccountReason(authStatus({ managedGate: MANAGED_GATE }))).toBeNull()
    expect(signedOutAccountReason(null)).toBeNull()
  })
})

describe('SidebarAccountInvite', () => {
  it('shows what an account adds and signs in directly while signed out', () => {
    const connect = setAuth(authStatus())
    render(<SidebarAccountInvite />)

    expect(screen.getByRole('heading', { name: 'Sign in to Knotport' })).toBeTruthy()
    expect(screen.getByText('Local bots keep working. An account adds:')).toBeTruthy()
    expect(screen.getByText('People & groups')).toBeTruthy()
    expect(screen.getByText('Your phone, anywhere')).toBeTruthy()
    expect(screen.getByText('Knotport Network')).toBeTruthy()
    expect(screen.getByText('Google, Apple, GitHub or email')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Sign in or create account' }))
    expect(connect).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().activeView).not.toBe('settings')
  })

  it('asks an expired session to sign in again', () => {
    setAuth(authStatus({ state: 'reconnect-required' }))
    render(<SidebarAccountInvite />)

    expect(screen.getByRole('heading', { name: 'Sign in again' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign in or create account' })).toBeTruthy()
  })

  it.each([
    ['connected', authStatus({ state: 'connected' })],
    ['unconfigured', authStatus({ configured: false, state: 'unconfigured' })],
    ['managed', authStatus({ managedGate: MANAGED_GATE })],
    ['still loading', null]
  ])('stays out of the sidebar when %s', (_label, status) => {
    setAuth(status)
    const { container } = render(<SidebarAccountInvite />)
    expect(container.innerHTML).toBe('')
  })

  it('folds into a Sign in pill that this profile remembers and that still signs in directly', () => {
    const connect = setAuth(authStatus())
    const { unmount } = render(<SidebarAccountInvite />)

    fireEvent.click(screen.getByRole('button', { name: 'Hide account card' }))
    expect(card()).toBeNull()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBe(pill())

    unmount()
    render(<SidebarAccountInvite />)
    expect(card()).toBeNull()
    fireEvent.click(pill()!)
    expect(connect).toHaveBeenCalledTimes(1)
  })

  it('keeps the card for another profile after one profile hides it', () => {
    setAuth(authStatus())
    render(<SidebarAccountInvite />)
    fireEvent.click(screen.getByRole('button', { name: 'Hide account card' }))
    expect(pill()).not.toBeNull()

    setAuth(authStatus({ activeProfileId: 'personal' }))
    expect(card()).not.toBeNull()
    expect(pill()).toBeNull()
  })

  it('shows the browser hand-off under the button while its sign-in waits', () => {
    // The browser step stays open until the user finishes or cancels it.
    setAuth(
      authStatus(),
      vi.fn(() => new Promise<null>(() => {}))
    )
    render(<SidebarAccountInvite />)
    expect(screen.queryByText('Finish in your browser: sign in or create an account.')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Sign in or create account' }))
    act(() => {
      useAppStore.setState({
        knotportProfileSignInProgress: { link: 'https://knotport.com/sign-in' }
      })
    })
    expect(screen.getByText('Finish in your browser: sign in or create an account.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy sign-in link' })).toBeTruthy()
    expect(screen.queryByText('Google, Apple, GitHub or email')).toBeNull()
  })
})
