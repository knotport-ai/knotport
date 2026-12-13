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
  it('renders People header, sign-in prompt, and add button when signed out, and opens account settings on click', () => {
    act(() => {
      useAppStore.setState({
        knotportProfileAuthStatus: {
          activeProfileId: 'default',
          configured: true,
          state: 'local',
          persistence: 'none'
        }
      })
    })

    renderPeopleSection()

    expect(screen.getByText('People')).toBeTruthy()
    const promptButton = screen.getByRole('button', {
      name: 'Sign in to add people and chat 1:1'
    })
    const addButton = screen.getByRole('button', { name: 'Sign in to add a person' })
    expect(screen.queryByText('Session expired — sign in again')).toBeNull()

    fireEvent.click(promptButton)
    expect(useAppStore.getState().activeView).toBe('settings')
    expect(useAppStore.getState().settingsNavigationTarget).toEqual({
      pane: 'knotport-account',
      repoId: null
    })

    act(() => {
      useAppStore.setState({
        activeView: useAppStore.getInitialState().activeView,
        settingsNavigationTarget: null
      })
    })

    fireEvent.click(addButton)
    expect(useAppStore.getState().activeView).toBe('settings')
    expect(useAppStore.getState().settingsNavigationTarget).toEqual({
      pane: 'knotport-account',
      repoId: null
    })
  })

  it('renders reconnect copy and tooltip label when authStatus is reconnect-required', () => {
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

    renderPeopleSection()

    expect(screen.getByText('People')).toBeTruthy()
    const promptButton = screen.getByRole('button', {
      name: 'Session expired — sign in again'
    })
    const addButton = screen.getByRole('button', { name: 'Sign in again to add a person' })
    expect(screen.queryByText('Sign in to add people and chat 1:1')).toBeNull()

    fireEvent.click(promptButton)
    expect(useAppStore.getState().activeView).toBe('settings')
    expect(useAppStore.getState().settingsNavigationTarget).toEqual({
      pane: 'knotport-account',
      repoId: null
    })

    act(() => {
      useAppStore.setState({
        activeView: useAppStore.getInitialState().activeView,
        settingsNavigationTarget: null
      })
    })

    fireEvent.click(addButton)
    expect(useAppStore.getState().activeView).toBe('settings')
    expect(useAppStore.getState().settingsNavigationTarget).toEqual({
      pane: 'knotport-account',
      repoId: null
    })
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
