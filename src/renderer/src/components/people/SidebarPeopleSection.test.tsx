// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { PeopleSourceContext, type PeopleSource } from './people-source'
import type { PeopleSnapshot } from './people-view-model'
import { SidebarPeopleSection } from './SidebarPeopleSection'

vi.mock('@dnd-kit/utilities', () => ({
  useCombinedRefs:
    (
      ...refs: (React.Ref<HTMLElement> | ((node: HTMLElement | null) => void) | null | undefined)[]
    ) =>
    (node: HTMLElement | null) => {
      for (const ref of refs) {
        if (typeof ref === 'function') {
          ref(node)
        } else if (ref && typeof ref === 'object' && 'current' in ref) {
          ;(ref as { current: HTMLElement | null }).current = node
        }
      }
    }
}))

const OFF_SNAPSHOT = { kind: 'off' } as const

function makeSource(snapshot: PeopleSnapshot): PeopleSource {
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    refresh: () => {},
    findPerson: async () => null,
    sendRequest: async () => {
      throw new Error('off')
    },
    answerRequest: async () => {
      throw new Error('off')
    },
    setUseMyAgents: async () => {
      throw new Error('off')
    },
    removeContact: async () => {
      throw new Error('off')
    }
  }
}

function renderPeopleSection(snapshot: PeopleSnapshot = OFF_SNAPSHOT): ReturnType<typeof render> {
  const source = makeSource(snapshot)
  return render(
    <TooltipProvider>
      <PeopleSourceContext.Provider value={source}>
        <SidebarPeopleSection />
      </PeopleSourceContext.Provider>
    </TooltipProvider>
  )
}

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('SidebarPeopleSection signed-out and reconnect-required states', () => {
  function signOut(state: 'local' | 'reconnect-required'): ReturnType<typeof vi.fn> {
    const connect = vi.fn(async () => null)
    act(() => {
      useAppStore.setState({
        connectCurrentKnotportProfile: connect,
        knotportProfileAuthStatus: {
          activeProfileId: 'default',
          configured: true,
          state,
          persistence: 'none'
        }
      })
    })
    return connect
  }

  it('signs in right away from the prompt and the add button when signed out', () => {
    const connect = signOut('local')

    renderPeopleSection()

    expect(screen.getByText('Sign in to add people and chat 1:1')).toBeTruthy()
    expect(screen.queryByText('Session expired — sign in again')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Sign in or create account' }))
    expect(connect).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Sign in to add a person' }))
    expect(connect).toHaveBeenCalledTimes(2)
    // Signing in no longer detours through Settings.
    expect(useAppStore.getState().activeView).not.toBe('settings')
    expect(useAppStore.getState().settingsNavigationTarget).toBeNull()
  })

  it('renders reconnect copy and signs in again in place when the session expired', () => {
    const connect = signOut('reconnect-required')

    renderPeopleSection()

    expect(screen.getByText('Session expired — sign in again')).toBeTruthy()
    expect(screen.queryByText('Sign in to add people and chat 1:1')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again to add a person' }))
    expect(connect).toHaveBeenCalledTimes(2)
    expect(useAppStore.getState().activeView).not.toBe('settings')
  })

  it('offers no sign-in button when this build has no sign-in', () => {
    const connect = signOut('local')
    act(() => {
      useAppStore.setState({
        knotportProfileAuthStatus: {
          activeProfileId: 'default',
          configured: false,
          state: 'unconfigured',
          persistence: 'none'
        }
      })
    })

    renderPeopleSection()

    expect(screen.getByText('Knotport sign-in is unavailable in this build.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Sign in or create account' })).toBeNull()
    const addButton = screen.getByRole('button', { name: 'Sign in to add a person' })
    expect(addButton.hasAttribute('disabled')).toBe(true)
    expect(connect).not.toHaveBeenCalled()
  })

  it('updates reactively when authStatus changes to reconnect-required', () => {
    renderPeopleSection()
    expect(screen.getByText('Sign in to add people and chat 1:1')).toBeTruthy()

    act(() => {
      useAppStore.setState({
        knotportProfileAuthStatus: {
          activeProfileId: 'default',
          configured: true,
          state: 'reconnect-required',
          persistence: 'none'
        }
      })
    })

    expect(screen.getByText('Session expired — sign in again')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign in again to add a person' })).toBeTruthy()
  })
})
