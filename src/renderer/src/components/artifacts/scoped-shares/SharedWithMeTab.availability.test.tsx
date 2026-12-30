// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useCollaborationShares } from './SharedWithMeTab'

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'api')
})

it('knows on the next visit, in the first frame, whether an account has shares', async () => {
  let answer: (shares: boolean) => void = () => {}
  const capabilities = vi.fn(
    () =>
      new Promise((resolve) => {
        answer = (shares) => resolve({ ok: true, value: { shares } })
      })
  )
  Reflect.set(window, 'api', { collaboration: { capabilities } })

  const first = renderHook(() => useCollaborationShares('account-a'))
  expect(first.result.current).toBe(false)
  await act(async () => answer(true))
  expect(first.result.current).toBe(true)
  first.unmount()

  const initialProps: { account: string | null } = { account: 'account-a' }
  const second = renderHook(({ account }) => useCollaborationShares(account), { initialProps })
  expect(second.result.current).toBe(true)
  // It still asks again, and another account never borrows the answer.
  expect(capabilities).toHaveBeenCalledTimes(2)
  second.rerender({ account: 'account-b' })
  expect(second.result.current).toBe(false)
  second.rerender({ account: null })
  expect(second.result.current).toBe(false)
})
