// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useLoadFailureToast } from './use-load-failure-toast'

beforeEach(() => {
  vi.spyOn(toast, 'error').mockReturnValue('')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const message = (error: unknown): string => `Failed: ${String(error)}`

it('says each new failure once', () => {
  const initialProps: { error: unknown } = { error: null }
  const { rerender } = renderHook(({ error }) => useLoadFailureToast(error, message), {
    initialProps
  })
  expect(toast.error).not.toHaveBeenCalled()
  rerender({ error: 'offline' })
  rerender({ error: 'offline' })
  expect(vi.mocked(toast.error).mock.calls).toEqual([['Failed: offline']])
  rerender({ error: null })
  rerender({ error: 'denied' })
  expect(vi.mocked(toast.error).mock.calls).toEqual([['Failed: offline'], ['Failed: denied']])
})

it('stays quiet about a failure remembered from an earlier visit', () => {
  const initialProps: { error: unknown } = { error: 'offline' }
  const { rerender } = renderHook(({ error }) => useLoadFailureToast(error, message), {
    initialProps
  })
  expect(toast.error).not.toHaveBeenCalled()
  // This visit's own load fails in turn.
  rerender({ error: 'denied' })
  expect(vi.mocked(toast.error).mock.calls).toEqual([['Failed: denied']])
})
