// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { setLanPairingCode, useLanPairingCode } from './lan-pairing-code-store'

afterEach(() => {
  cleanup()
  setLanPairingCode('', undefined)
})

it('shows only the short code for the current pairing offer and clears it on rotation', () => {
  const { result, rerender } = renderHook((url: string) => useLanPairingCode(url), {
    initialProps: 'first'
  })
  act(() => setLanPairingCode('first', '123456'))
  expect(result.current).toBe('123456')
  rerender('second')
  expect(result.current).toBeNull()
  act(() => setLanPairingCode('second', '654321'))
  expect(result.current).toBe('654321')
  act(() => setLanPairingCode('second', undefined))
  expect(result.current).toBeNull()
})
