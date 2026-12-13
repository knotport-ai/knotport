// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import type {
  KeybindingActionId,
  KeybindingOverrides
} from '../../../../../shared/keybindings/types'
import { useAppStore } from '../../../store/index'
import { TooltipProvider } from '../../ui/tooltip'
import { ShortcutsPane } from './ShortcutsPane'

const initialStoreState = useAppStore.getState()
let previousWindowApi: unknown

beforeEach(() => {
  previousWindowApi = (window as unknown as { api?: unknown }).api
  ;(window as unknown as { api: unknown }).api = {
    ui: { setShortcutRecorderFocused: vi.fn() }
  }
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/tmp'),
      terminalShortcutPolicy: 'knotport-first',
      experimentalAgentDashboardPopout: true
    },
    settingsSearchQuery: '',
    keybindings: {}
  })
})

afterEach(() => {
  cleanup()
  ;(window as unknown as { api?: unknown }).api = previousWindowApi
  useAppStore.setState(initialStoreState, true)
  vi.restoreAllMocks()
})

function renderShortcutsPane() {
  return render(
    <TooltipProvider delayDuration={0}>
      <ShortcutsPane />
    </TooltipProvider>
  )
}

describe('ShortcutsPane full-width toolbar and interactions', () => {
  it('renders a full-width horizontal filter toolbar without a squeezed 16rem side rail', () => {
    const { container } = renderShortcutsPane()

    const toolbar = container.querySelector<HTMLElement>('[data-shortcut-filter-toolbar]')
    expect(toolbar).not.toBeNull()
    expect(container.querySelector('aside')).toBeNull()
    expect(container.innerHTML).not.toContain('grid-cols-[16rem')

    const filterGroup = screen.getByRole('radiogroup', { name: 'Shortcut status filters' })
    expect(filterGroup).not.toBeNull()
    expect(screen.getByRole('radio', { name: /^All \(\d+\)$/ })).not.toBeNull()
    expect(screen.getByRole('radio', { name: /^Modified \(0\)$/ })).not.toBeNull()
    expect(screen.getByRole('radio', { name: /^Unassigned \(\d+\)$/ })).not.toBeNull()
    expect(screen.getByRole('radio', { name: /^Conflicts \(0\)$/ })).not.toBeNull()

    // Global policy select shows "Knotport first" once; shortcut rows omit repetitive per-row badges.
    expect(screen.getByText('Go to file')).not.toBeNull()
    expect(screen.getAllByText('Knotport first')).toHaveLength(1)
    expect(container.querySelectorAll('[data-slot="badge"]')).toHaveLength(0)
  })

  it('filters shortcuts by search query and segmented status tabs with live counts', () => {
    useAppStore.setState({
      keybindings: { 'worktree.quickOpen': ['Mod+Alt+P'] }
    })

    const { container } = renderShortcutsPane()
    const countNode = container.querySelector<HTMLElement>('[data-shortcut-filter-count]')
    const totalCount = Number(countNode?.textContent?.split('/')[1])
    expect(totalCount).toBeGreaterThan(20)
    expect(countNode?.textContent).toBe(`${totalCount}/${totalCount}`)

    const searchInput = screen.getByRole('textbox', { name: 'Find shortcuts' })
    fireEvent.change(searchInput, { target: { value: 'Go to file' } })

    expect(countNode?.textContent).toBe(`1/${totalCount}`)
    expect(screen.getByText('Go to file')).not.toBeNull()
    expect(screen.queryByText('Open settings')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Clear shortcut search' }))
    expect(countNode?.textContent).toBe(`${totalCount}/${totalCount}`)

    fireEvent.click(screen.getByRole('radio', { name: 'Modified (1)' }))
    expect(countNode?.textContent).toBe(`1/${totalCount}`)
    expect(screen.getByText('Go to file')).not.toBeNull()
    expect(screen.queryByText('Open settings')).toBeNull()
  })

  it('supports recording a new binding, disabling/enabling, and resetting a shortcut', async () => {
    const setKeybindingOverride = vi.fn(
      async (actionId: KeybindingActionId, bindings: string[]) => {
        useAppStore.setState((state) => ({
          keybindings: { ...state.keybindings, [actionId]: bindings }
        }))
      }
    )
    const disableKeybindingAction = vi.fn(async (actionId: KeybindingActionId) => {
      useAppStore.setState((state) => ({
        keybindings: { ...state.keybindings, [actionId]: [] }
      }))
    })
    const resetKeybindingOverride = vi.fn(async (actionId: KeybindingActionId) => {
      useAppStore.setState((state) => {
        const next: KeybindingOverrides = { ...state.keybindings }
        delete next[actionId]
        return { keybindings: next }
      })
    })
    useAppStore.setState({
      setKeybindingOverride,
      disableKeybindingAction,
      resetKeybindingOverride
    })

    renderShortcutsPane()
    fireEvent.change(screen.getByRole('textbox', { name: 'Find shortcuts' }), {
      target: { value: 'Go to file' }
    })

    // Record a new chord.
    const recorder = screen.getByRole('button', { name: 'Change shortcut for Go to file' })
    fireEvent.click(recorder)
    const activeRecorder = screen.getByRole('button', {
      name: /Press shortcut keys for Go to file/i
    })
    fireEvent.keyDown(activeRecorder, { key: 'l', code: 'KeyL', ctrlKey: true, altKey: true })

    await waitFor(() => {
      expect(setKeybindingOverride).toHaveBeenCalledWith('worktree.quickOpen', ['Mod+Alt+L'])
    })

    // Disable and re-enable from remembered bindings.
    fireEvent.click(screen.getByRole('button', { name: 'Disable Go to file' }))
    await waitFor(() => {
      expect(disableKeybindingAction).toHaveBeenCalledWith('worktree.quickOpen')
      expect(screen.getByRole('button', { name: 'Enable Go to file' })).not.toBeNull()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Enable Go to file' }))
    await waitFor(() => {
      expect(setKeybindingOverride).toHaveBeenLastCalledWith('worktree.quickOpen', ['Mod+Alt+L'])
    })

    // Reset back to default.
    fireEvent.click(screen.getByRole('button', { name: 'Reset Go to file to default' }))
    await waitFor(() => {
      expect(resetKeybindingOverride).toHaveBeenCalledWith('worktree.quickOpen')
    })
  })
})
