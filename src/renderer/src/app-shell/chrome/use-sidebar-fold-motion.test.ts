// @vitest-environment happy-dom

import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AppState } from '@/store/types'
import { useAppStore } from '@/store/index'
import { useSidebarFoldMotion } from './use-sidebar-fold-motion'

vi.mock('@/store/index', async () => {
  const { create } = await import('zustand')
  return { useAppStore: create<Partial<AppState>>(() => ({})) }
})

const frame = document.createElement('div')

beforeEach(() => {
  vi.useFakeTimers()
  useAppStore.setState({ activeView: 'terminal', sidebarOpen: true })
  renderHook(() => useSidebarFoldMotion({ current: frame }))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('marks the shell only while the list folds', () => {
  useAppStore.setState({ sidebarOpen: false })
  expect(frame.hasAttribute('data-sidebar-folding')).toBe(true)
  vi.advanceTimersByTime(240)
  expect(frame.hasAttribute('data-sidebar-folding')).toBe(false)
})

it('leaves a page change without the motion', () => {
  useAppStore.setState({ activeView: 'tasks', sidebarOpen: false })
  expect(frame.hasAttribute('data-sidebar-folding')).toBe(false)
})
