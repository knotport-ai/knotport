// @vitest-environment happy-dom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AppState } from '@/store/types'
import { useAppStore } from '@/store/index'
import { playSidebarFold } from './play-sidebar-fold'
import { isSidebarFolding, onSidebarFoldSettled, useSidebarRoom } from './sidebar-room'
import { useSidebarFoldMotion } from './use-sidebar-fold-motion'

vi.mock('@/store/index', async () => {
  const { create } = await import('zustand')
  return { useAppStore: create<Partial<AppState>>(() => ({})) }
})
vi.mock('./play-sidebar-fold', () => ({ playSidebarFold: vi.fn() }))

const play = vi.mocked(playSidebarFold)
const fold = { turn: vi.fn(), stop: vi.fn() }
const frame = document.createElement('div')
frame.animate = vi.fn()
const frameRef = { current: frame }
let reducedMotion = false

function finish(): void {
  act(() => play.mock.calls.at(-1)![2]())
}

function toggle(open: boolean): void {
  act(() => useAppStore.setState({ sidebarOpen: open }))
}

function renderShell(): { room: () => boolean } {
  const { result } = renderHook(() => {
    useSidebarFoldMotion(frameRef)
    return useSidebarRoom()
  })
  return { room: () => result.current }
}

beforeEach(() => {
  vi.clearAllMocks()
  play.mockReturnValue(fold)
  reducedMotion = false
  vi.spyOn(window, 'matchMedia').mockImplementation(
    () =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fold reads only `matches`.
      ({ matches: reducedMotion }) as MediaQueryList
  )
  useAppStore.setState({ activeView: 'terminal', sidebarOpen: true })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('gives the page the room first when the list folds', () => {
  const shell = renderShell()
  toggle(false)
  expect(shell.room()).toBe(false)
  expect(play).toHaveBeenCalledWith(frame, false, expect.any(Function))
  expect(isSidebarFolding()).toBe(true)
  finish()
  expect(fold.stop).toHaveBeenCalledOnce()
  expect(isSidebarFolding()).toBe(false)
})

it('takes the room back last when the list opens', () => {
  useAppStore.setState({ sidebarOpen: false })
  const shell = renderShell()
  toggle(true)
  expect(shell.room()).toBe(false)
  expect(play).toHaveBeenCalledWith(frame, true, expect.any(Function))
  finish()
  expect(shell.room()).toBe(true)
  expect(fold.stop).toHaveBeenCalledOnce()
})

it('turns around where it is when toggled again', () => {
  const shell = renderShell()
  toggle(false)
  toggle(true)
  expect(fold.turn).toHaveBeenCalledWith(true)
  expect(play).toHaveBeenCalledOnce()
  expect(shell.room()).toBe(false)
  finish()
  expect(shell.room()).toBe(true)
})

it('does not move when the page changes, or without motion', () => {
  const shell = renderShell()
  act(() => useAppStore.setState({ activeView: 'tasks', sidebarOpen: false }))
  expect(shell.room()).toBe(false)
  reducedMotion = true
  act(() => useAppStore.setState({ activeView: 'terminal' }))
  toggle(true)
  expect(shell.room()).toBe(true)
  expect(play).not.toHaveBeenCalled()
})

it('ends a motion the page leaves, and tells whoever waited for it', () => {
  const settled = vi.fn()
  const off = onSidebarFoldSettled(settled)
  renderShell()
  toggle(false)
  act(() => useAppStore.setState({ activeView: 'settings' }))
  expect(settled).toHaveBeenCalledOnce()
  expect(fold.stop).toHaveBeenCalled()
  off()
})
