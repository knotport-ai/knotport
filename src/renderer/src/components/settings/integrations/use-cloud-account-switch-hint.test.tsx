// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useSwitchedAccount } from './use-cloud-account-switch-hint'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const read = (key: string | null) =>
  renderHook(() => useSwitchedAccount('claude', key, 'alex@example.com')).result

describe('useSwitchedAccount', () => {
  it('stays quiet for the first account and while the account is unknown', () => {
    expect(read('one').current).toBeNull()
    expect(read(null).current).toBeNull()
    expect(read('one').current).toBeNull()
  })

  it('speaks once per switch, until dismissed', () => {
    read('one')
    const switched = read('two')
    expect(switched.current?.label).toBe('alex@example.com')
    expect(read('two').current).not.toBeNull()
    act(() => switched.current?.dismiss())
    expect(switched.current).toBeNull()
    expect(read('two').current).toBeNull()
    expect(read('one').current).not.toBeNull()
  })
})
