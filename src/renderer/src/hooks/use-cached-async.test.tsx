// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAsyncCache, useCachedAsync } from './use-cached-async'

afterEach(cleanup)

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (e: Error) => void }

/** A fetcher whose answers the test gives one by one. */
function heldFetcher<T>() {
  const calls: Deferred<T>[] = []
  const fetcher = vi.fn(() => {
    const call = Promise.withResolvers<T>()
    calls.push(call)
    return call.promise
  })
  const answer = (index: number, value: T): Promise<void> =>
    act(async () => calls[index].resolve(value))
  const fail = (index: number, error: Error): Promise<void> =>
    act(async () => calls[index].reject(error))
  return { fetcher, answer, fail }
}

const HOST = { host: 'local' }

describe('useCachedAsync', () => {
  it('loads once, then shows the last value in the first frame of the next visit', async () => {
    const cache = createAsyncCache<string[]>()
    const { fetcher, answer } = heldFetcher<string[]>()
    const first = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    expect(first.result.current).toMatchObject({ data: undefined, loaded: false, loading: true })
    await answer(0, ['a'])
    expect(first.result.current).toMatchObject({ data: ['a'], loaded: true, loading: false })
    first.unmount()

    const seen: unknown[] = []
    const second = renderHook(() => {
      const value = useCachedAsync(cache, HOST, fetcher)
      seen.push(value.data)
      return value
    })
    expect(seen[0]).toEqual(['a'])
    // The check behind it runs without a spinner, and brings the newer value.
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(second.result.current).toMatchObject({ loading: false, refreshing: false })
    await answer(1, ['a', 'b'])
    expect(second.result.current.data).toEqual(['a', 'b'])
  })

  it('keeps the same object when the answer is equal', async () => {
    const cache = createAsyncCache<{ rows: string[] }>()
    const { fetcher, answer } = heldFetcher<{ rows: string[] }>()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await answer(0, { rows: ['a'] })
    const { data } = result.current
    act(() => void result.current.refresh())
    expect(result.current.refreshing).toBe(true)
    await answer(1, { rows: ['a'] })
    expect(result.current.data).toBe(data)
    expect(result.current.refreshing).toBe(false)
  })

  it('leaves the last value in place when a refresh fails', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, fail } = heldFetcher<string>()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await answer(0, 'old')
    act(() => void result.current.refresh())
    const offline = new Error('offline')
    await fail(1, offline)
    expect(result.current).toMatchObject({ data: 'old', error: offline, refreshing: false })
    act(() => void result.current.refresh())
    await answer(2, 'new')
    expect(result.current).toMatchObject({ data: 'new', error: null })
  })

  it('stops loading when the first load fails', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, fail } = heldFetcher<string>()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await fail(0, new Error('offline'))
    expect(result.current).toMatchObject({ data: undefined, loaded: false, loading: false })
  })

  it('never shows one host what another one answered', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher<string>()
    const { result, rerender } = renderHook(
      ({ host }) => useCachedAsync(cache, { host }, fetcher),
      {
        initialProps: { host: 'local' }
      }
    )
    await answer(0, 'from local')
    rerender({ host: 'devbox' })
    expect(result.current).toMatchObject({ data: undefined, loading: true })
    await answer(1, 'from devbox')
    expect(result.current.data).toBe('from devbox')
    rerender({ host: 'local' })
    expect(result.current.data).toBe('from local')
  })

  it('drops an older answer that arrives after a newer one', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher<string>()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    act(() => void result.current.refresh())
    await answer(1, 'newer')
    await answer(0, 'older')
    expect(result.current.data).toBe('newer')
  })

  it('shares one load and one value between components', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher<string>()
    const one = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    const two = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    expect(fetcher).toHaveBeenCalledOnce()
    await answer(0, 'shared')
    expect([one.result.current.data, two.result.current.data]).toEqual(['shared', 'shared'])
  })

  it('waits while disabled', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher } = heldFetcher<string>()
    const { rerender } = renderHook(
      ({ enabled }) => useCachedAsync(cache, HOST, fetcher, { enabled }),
      { initialProps: { enabled: false } }
    )
    expect(fetcher).not.toHaveBeenCalled()
    rerender({ enabled: true })
    expect(fetcher).toHaveBeenCalledOnce()
  })
})
