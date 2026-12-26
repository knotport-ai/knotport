// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { SharedWithMeTab } from './SharedWithMeTab'

vi.mock('../bots/use-unified-groups', () => ({
  useUnifiedGroups: () => ({ accountId: null, reachable: false, groups: [] })
}))

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('SharedWithMeTab signed out', () => {
  it('signs in right there instead of opening Settings', () => {
    const connect = vi.fn(async () => null)
    const openSettingsPage = vi.fn()
    useAppStore.setState({
      connectCurrentKnotportProfile: connect,
      openSettingsPage,
      knotportProfileAuthStatus: {
        activeProfileId: 'default',
        configured: true,
        state: 'local',
        persistence: 'none'
      }
    })
    render(<SharedWithMeTab api={null} signedIn={false} viewerName={null} refreshSignal={0} />)

    expect(screen.getByText('Sign in to see what is shared with you')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in or create account' }))
    expect(connect).toHaveBeenCalledOnce()
    expect(openSettingsPage).not.toHaveBeenCalled()
  })
})
