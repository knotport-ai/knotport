// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearAsyncCache,
  createAsyncCache,
  useCachedAsync,
  useCachedState
} from './use-cached-async'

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

  it('gives each load the last value, so an answer can build on it', async () => {
    const cache = createAsyncCache<number[]>()
    const { result } = renderHook(() =>
      useCachedAsync(cache, HOST, async (last) => [...(last ?? []), (last?.length ?? 0) + 1])
    )
    await act(async () => {})
    expect(result.current.data).toEqual([1])
    await act(() => result.current.refresh())
    expect(result.current.data).toEqual([1, 2])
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

  it('rechecks without a sign of it, and leaves a failure to whoever asked', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, fail } = heldFetcher<string>()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await answer(0, 'first')
    const failed = result.current.recheck()
    const caught = expect(failed).rejects.toThrow('away')
    expect(result.current.refreshing).toBe(false)
    await fail(1, new Error('away'))
    await caught
    expect(result.current).toMatchObject({ data: 'first', error: null })
    act(() => void result.current.recheck())
    await answer(2, 'second')
    expect(result.current.data).toBe('second')
  })

  it('drops a recheck that a newer load has overtaken, whichever answers last', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, fail } = heldFetcher<string>()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await answer(0, 'first')
    const slow = result.current.recheck()
    const failing = result.current.recheck()
    act(() => void result.current.recheck())
    await answer(3, 'newest')
    await answer(1, 'old')
    await fail(2, new Error('away'))
    await expect(slow).resolves.toBeUndefined()
    await expect(failing).resolves.toBeUndefined()
    expect(result.current.data).toBe('newest')
  })

  it('does not wait for a recheck on a new visit, which would never hear of its failure', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher<string>()
    const first = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await answer(0, 'first')
    act(() => void first.result.current.recheck())
    const second = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    expect(fetcher).toHaveBeenCalledTimes(3)
    await answer(2, 'second')
    expect(second.result.current).toMatchObject({ data: 'second', upToDate: true })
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

  it('hides what it loaded once disabled, and drops the answer on its way', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher<string>()
    const { result, rerender } = renderHook(
      ({ enabled }) => useCachedAsync(cache, HOST, fetcher, { enabled }),
      { initialProps: { enabled: true } }
    )
    await answer(0, 'before')
    act(() => void result.current.refresh())
    rerender({ enabled: false })
    const hidden = { data: undefined, loaded: false, loading: false, refreshing: false }
    expect(result.current).toMatchObject(hidden)
    await answer(1, 'late')
    expect(result.current).toMatchObject(hidden)
    await act(() => result.current.refresh())
    expect(fetcher).toHaveBeenCalledTimes(2)
    rerender({ enabled: true })
    expect(result.current.data).toBe('before')
    await answer(2, 'after')
    expect(result.current.data).toBe('after')
  })

  it('says whether the value was read since it opened', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, fail } = heldFetcher<string>()
    const first = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    expect(first.result.current.upToDate).toBe(false)
    await answer(0, 'same')
    expect(first.result.current.upToDate).toBe(true)
    first.unmount()
    const second = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    expect(second.result.current).toMatchObject({ data: 'same', upToDate: false })
    await fail(1, new Error('offline'))
    act(() => second.result.current.update('changed here'))
    expect(second.result.current).toMatchObject({ data: 'changed here', upToDate: false })
    act(() => void second.result.current.refresh())
    await answer(2, 'changed here')
    expect(second.result.current.upToDate).toBe(true)
  })

  it('forgets everything on request, with the answers still on their way', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher<string>()
    const first = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await answer(0, 'old')
    act(() => void first.result.current.refresh())
    first.unmount()
    clearAsyncCache(cache)
    await answer(1, 'late')
    const second = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    expect(second.result.current).toMatchObject({ data: undefined, loading: true })
    act(() => second.result.current.update((value) => `${value} edited`))
    expect(second.result.current.loaded).toBe(false)
  })

  it('asks again on a new visit rather than wait for what the last one left running', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher<string>()
    const first = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    act(() => void first.result.current.refresh())
    first.unmount()
    const second = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(second.result.current.refreshing).toBe(false)
    await answer(2, 'this visit')
    await answer(1, 'last visit')
    expect(second.result.current.data).toBe('this visit')
  })

  it('reads again when its revision changes, even with an older load still running', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher<string>()
    const { result, rerender } = renderHook(
      ({ revision }) => useCachedAsync(cache, HOST, fetcher, { revision }),
      { initialProps: { revision: 1 } }
    )
    rerender({ revision: 1 })
    expect(fetcher).toHaveBeenCalledOnce()
    rerender({ revision: 2 })
    expect(fetcher).toHaveBeenCalledTimes(2)
    await answer(1, 'after the change')
    await answer(0, 'before the change')
    expect(result.current.data).toBe('after the change')
  })

  it("shows an action's answer at once and drops the load it overtook", async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher<string>()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    act(() => result.current.update('saved'))
    expect(result.current).toMatchObject({ data: 'saved', loaded: true, loading: false })
    await answer(0, 'stale')
    expect(result.current.data).toBe('saved')
  })
})

describe('useCachedState', () => {
  const NONE: string[] = []

  it('opens on the last value of its own host', () => {
    const cache = createAsyncCache<string[]>()
    const first = renderHook(() => useCachedState(cache, HOST, NONE))
    expect(first.result.current).toEqual([NONE, expect.any(Function), false])
    act(() => first.result.current[1](['a']))
    act(() => first.result.current[1]((rows) => [...rows, 'b']))
    first.unmount()
    const again = renderHook(() => useCachedState(cache, HOST, NONE))
    expect(again.result.current[0]).toEqual(['a', 'b'])
    expect(again.result.current[2]).toBe(true)
    const other = renderHook(() => useCachedState(cache, { host: 'server' }, NONE))
    expect(other.result.current[0]).toBe(NONE)
    expect(other.result.current[2]).toBe(false)
  })

  it('keeps a late answer on the host it was asked of', () => {
    const cache = createAsyncCache<string[]>()
    const { result, rerender } = renderHook(({ host }) => useCachedState(cache, { host }, NONE), {
      initialProps: { host: 'local' }
    })
    const answerForLocal = result.current[1]
    rerender({ host: 'server' })
    act(() => answerForLocal(['local row']))
    expect(result.current[0]).toBe(NONE)
    rerender({ host: 'local' })
    expect(result.current[0]).toEqual(['local row'])
  })
})
