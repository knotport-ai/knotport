// @vitest-environment happy-dom
// The `read` answer of `useCachedAsync`, case by case. What holds after any two steps is in
// use-cached-async.read-walk.test.tsx.
import { useLayoutEffect, type ReactNode } from 'react'
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFailureCause, type ReadFailure } from '../lib/read-state/make-read-state'
import { clearAsyncCache, createAsyncCache, useCachedAsync } from './use-cached-async'

afterEach(cleanup)

const MARKER = 'ECONNREFUSED 10.0.0.7:4317'
const HOST = { host: 'local' }

type Result = ReturnType<typeof useCachedAsync<string>>

/** A fetcher whose answers the test gives one by one, in any order. */
function heldFetcher() {
  const calls: PromiseWithResolvers<string>[] = []
  const fetcher = vi.fn((_last?: string) => {
    const call = Promise.withResolvers<string>()
    calls.push(call)
    return call.promise
  })
  const answer = (index: number, value: string): Promise<void> =>
    act(async () => calls[index].resolve(value))
  const refuse = (index: number, error: unknown = new Error(MARKER)): Promise<void> =>
    act(async () => calls[index].reject(error))
  return { calls, fetcher, answer, refuse }
}

/** The failure the read shows, as the failed state or beside a kept value. */
function shownFailure({ read }: Result): ReadFailure | null {
  return read?.status === 'failed' ? read.failure : read?.status === 'ready' ? read.stale : null
}

function failureOf(result: Result): ReadFailure {
  const failure = shownFailure(result)
  if (!failure) {
    throw new Error(`No failure in a read that is ${result.read?.status ?? 'off'}`)
  }
  return failure
}

describe('the read of useCachedAsync', () => {
  it('is loading before the first answer, and holds no value to mistake for none', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    expect(result.current.read).toMatchObject({ status: 'loading' })
    expect(result.current.read).not.toHaveProperty('value')
    await answer(0, '')
    expect(result.current.read).toMatchObject({ status: 'ready', value: '', stale: null })
  })

  it('is failed after a refused first read, even one refused without a reason', async () => {
    for (const reason of [new Error(MARKER), null, undefined]) {
      const cache = createAsyncCache<string>()
      const { calls, fetcher } = heldFetcher()
      const { result, unmount } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
      await act(async () => calls[0].reject(reason))
      expect(result.current.read).toMatchObject({ status: 'failed', failure: { retrying: false } })
      expect(readFailureCause(failureOf(result.current))).toBe(reason)
      // The fields beside it pass on what they were given, and null there has always meant no failure.
      expect(result.current.error).toBe(reason)
      expect(result.current.loading).toBe(reason === null)
      unmount()
    }
  })

  it('keeps the newest answer when an older one lands or fails late', async () => {
    for (const settleOld of ['answer', 'refuse'] as const) {
      const cache = createAsyncCache<string>()
      const held = heldFetcher()
      const { result, unmount } = renderHook(() => useCachedAsync(cache, HOST, held.fetcher))
      act(() => void result.current.refresh())
      await held.answer(1, 'newer')
      const newest = result.current.read
      await (settleOld === 'answer' ? held.answer(0, 'older') : held.refuse(0))
      expect(newest).toMatchObject({ status: 'ready', value: 'newer', stale: null })
      expect(result.current.read).toBe(newest)
      unmount()
    }
  })

  it('keeps the newest answer across a visit that ended and one that began', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, refuse } = heldFetcher()
    renderHook(() => useCachedAsync(cache, HOST, fetcher)).unmount()
    renderHook(() => useCachedAsync(cache, HOST, fetcher)).unmount()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await answer(2, 'this visit')
    await answer(0, 'first visit')
    await refuse(1)
    expect(result.current.read).toMatchObject({ value: 'this visit', stale: null })
  })

  it("never lets one host's late answer or failure into another's", async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, refuse } = heldFetcher()
    const { result, rerender } = renderHook(
      ({ host }) => useCachedAsync(cache, { host }, fetcher),
      { initialProps: { host: 'one' } }
    )
    rerender({ host: 'two' })
    await answer(0, 'from one')
    expect(result.current.read).toMatchObject({ status: 'loading' })
    await answer(1, 'from two')
    rerender({ host: 'three' })
    rerender({ host: 'two' })
    await refuse(2)
    expect(result.current.read).toMatchObject({ value: 'from two', stale: null })
  })

  it('marks a value kept after a failed refresh until a good one lands', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, refuse } = heldFetcher()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await answer(0, 'last')
    act(() => void result.current.refresh())
    expect(result.current.read).toMatchObject({ stale: null, refreshing: true })
    await refuse(1)
    expect(result.current.read).toMatchObject({
      status: 'ready',
      value: 'last',
      stale: { retrying: false },
      refreshing: false
    })
    act(() => void result.current.refresh())
    await answer(2, 'last')
    expect(result.current.read).toMatchObject({ value: 'last', stale: null })
  })

  it('counts each failed request once, for every screen that shows it', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, refuse } = heldFetcher()
    const same = new Error('offline')
    const one = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    const two = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await refuse(0, same)
    const first = failureOf(one.result.current)
    expect(failureOf(two.result.current)).toBe(first)
    act(() => first.retry())
    expect(failureOf(one.result.current)).toMatchObject({ id: first.id, retrying: true })
    await refuse(1, same)
    const second = failureOf(one.result.current)
    expect(second.id).not.toBe(first.id)
    expect(failureOf(two.result.current)).toBe(second)
  })

  it('marks a value whose quiet recheck failed, also for the next visit', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, refuse } = heldFetcher()
    const first = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await answer(0, 'last')
    const caught = expect(first.result.current.recheck()).rejects.toThrow(MARKER)
    await refuse(1)
    await caught
    const marked = { status: 'ready', value: 'last', stale: { retrying: false }, refreshing: false }
    expect(first.result.current.read).toMatchObject(marked)
    // The fields beside it leave that failure to whoever asked.
    expect(first.result.current).toMatchObject({ error: null, refreshing: false })
    const { id } = failureOf(first.result.current)
    first.unmount()
    const next = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    expect(next.result.current.read).toMatchObject({ ...marked, stale: { id } })
    await answer(2, 'newer')
    expect(next.result.current.read).toMatchObject({ value: 'newer', stale: null })
  })

  it('says a retry still runs after a silent check overtook it', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, refuse } = heldFetcher()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await answer(0, 'last')
    act(() => void result.current.refresh())
    await refuse(1)
    const failure = failureOf(result.current)
    act(() => failure.retry())
    expect(fetcher).toHaveBeenCalledTimes(3)
    act(() => void result.current.recheck().catch(() => {}))
    expect(fetcher).toHaveBeenCalledTimes(4)
    expect(result.current.read).toMatchObject({ stale: { retrying: true }, refreshing: true })
    expect(result.current.refreshing).toBe(false)
    // Pressed again in a later turn, it waits for that check.
    act(() => failure.retry())
    expect(fetcher).toHaveBeenCalledTimes(4)
    await answer(2, 'overtaken')
    expect(result.current.read).toMatchObject({ value: 'last', stale: { retrying: true } })
    await answer(3, 'newest')
    expect(result.current.read).toMatchObject({ value: 'newest', stale: null, refreshing: false })
    act(() => failure.retry())
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('waits for nothing that only a screen that has gone asked for', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher()
    const first = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await answer(0, 'last')
    first.unmount()
    act(() => void first.result.current.refresh())
    const next = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    // It takes that load for its own, and so does `refreshing`, though nobody here asked for it.
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(next.result.current.refreshing).toBe(true)
    expect(next.result.current.read).toMatchObject({ value: 'last', refreshing: false })
    await answer(1, 'newer')
    expect(next.result.current.read).toMatchObject({ value: 'newer', refreshing: false })
  })

  it('stays the same object while nothing about it changes', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher()
    const { result, rerender } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await answer(0, 'last')
    const before = result.current.read
    rerender()
    expect(result.current.read).toBe(before)
  })
})

describe('the retry of a failed read', () => {
  it('asks once for what failed, however often it is pressed', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, refuse } = heldFetcher()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await refuse(0)
    const failure = failureOf(result.current)
    act(() => {
      failure.retry()
      failure.retry()
    })
    act(() => failureOf(result.current).retry())
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(result.current.read).toMatchObject({ status: 'failed', failure: { retrying: true } })
    await answer(1, 'back')
    expect(result.current.read).toMatchObject({ status: 'ready', value: 'back', stale: null })
    act(() => failure.retry())
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('asks the scope that failed, after the screen that asked first has moved on', async () => {
    const cache = createAsyncCache<string>()
    const held = new Map<string, ReturnType<typeof heldFetcher>>()
    const forHost = (host: string): ReturnType<typeof heldFetcher> => {
      const known = held.get(host) ?? heldFetcher()
      held.set(host, known)
      return known
    }
    const open = (host: string) =>
      renderHook((props) => useCachedAsync(cache, props, () => forHost(props.host).fetcher()), {
        initialProps: { host }
      })
    const moves = open('one')
    const stays = open('one')
    moves.rerender({ host: 'two' })
    await forHost('one').refuse(0)
    act(() => failureOf(stays.result.current).retry())
    expect(forHost('one').fetcher).toHaveBeenCalledTimes(2)
    expect(forHost('two').fetcher).toHaveBeenCalledOnce()
    await forHost('one').answer(1, 'from one')
    expect(stays.result.current.read).toMatchObject({ value: 'from one' })
    expect(moves.result.current.read).toMatchObject({ status: 'loading' })
  })

  it('joins a request already out for the same thing', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, refuse } = heldFetcher()
    const first = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await refuse(0)
    first.unmount()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    expect(result.current.read).toMatchObject({ status: 'failed', failure: { retrying: false } })
    act(() => failureOf(result.current).retry())
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(result.current.read).toMatchObject({ status: 'failed', failure: { retrying: true } })
    await answer(1, 'back')
    expect(result.current.read).toMatchObject({ status: 'ready', value: 'back', stale: null })
  })

  it('never asks for another revision than the one that failed', async () => {
    const cache = createAsyncCache<string>()
    const older = heldFetcher()
    const newer = heldFetcher()
    const { result, rerender } = renderHook(
      ({ revision, fetcher }) => useCachedAsync(cache, HOST, fetcher, { revision }),
      { initialProps: { revision: 0, fetcher: older.fetcher } }
    )
    await older.refuse(0)
    const old = failureOf(result.current)
    rerender({ revision: 1, fetcher: newer.fetcher })
    act(() => old.retry())
    act(() => failureOf(result.current).retry())
    expect(older.fetcher).toHaveBeenCalledOnce()
    expect(newer.fetcher).toHaveBeenCalledOnce()
    expect(result.current.read).toMatchObject({ status: 'failed', failure: { retrying: false } })
    await newer.refuse(0)
    act(() => old.retry())
    expect(newer.fetcher).toHaveBeenCalledOnce()
    rerender({ revision: 1, fetcher: newer.fetcher })
    act(() => failureOf(result.current).retry())
    expect(older.fetcher).toHaveBeenCalledOnce()
    expect(newer.fetcher).toHaveBeenCalledTimes(2)
    await newer.answer(1, 'after the change')
    expect(result.current.read).toMatchObject({ value: 'after the change', stale: null })
  })

  it('ends with its visit, also when the same key is opened again', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, refuse } = heldFetcher()
    const { result, rerender } = renderHook(
      ({ key }) => useCachedAsync(cache, { host: 'local', key }, () => fetcher()),
      { initialProps: { key: 'a' } }
    )
    await refuse(0)
    const old = failureOf(result.current)
    rerender({ key: 'b' })
    act(() => old.retry())
    expect(fetcher).toHaveBeenCalledTimes(2)
    rerender({ key: 'a' })
    expect(fetcher).toHaveBeenCalledTimes(3)
    act(() => old.retry())
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(result.current.read).toMatchObject({ failure: { id: old.id, retrying: false } })
    act(() => failureOf(result.current).retry())
    expect(result.current.read).toMatchObject({ failure: { id: old.id, retrying: true } })
    await refuse(2)
    act(() => failureOf(result.current).retry())
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('asks nothing after the last screen closed, and keeps nothing to ask with', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, refuse } = heldFetcher()
    const one = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    const two = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await refuse(0)
    const failure = failureOf(one.result.current)
    const [entry] = cache.entries.values()
    one.unmount()
    expect(entry.fetcher).not.toBeNull()
    act(() => failure.retry())
    expect(fetcher).toHaveBeenCalledTimes(2)
    await refuse(1)
    const last = failureOf(two.result.current)
    two.unmount()
    expect(entry.fetcher).toBeNull()
    act(() => last.retry())
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('keeps nothing to ask with when it fails after the last screen closed', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, refuse } = heldFetcher()
    renderHook(() => useCachedAsync(cache, HOST, fetcher)).unmount()
    await refuse(0)
    expect([...cache.entries.values()][0].fetcher).toBeNull()
    // Nor when a refresh from before still asks.
    const { result, unmount } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    unmount()
    act(() => void result.current.refresh())
    await refuse(2)
    expect([...cache.entries.values()][0].fetcher).toBeNull()
  })

  it.each(['before', 'after'])(
    'asks nothing for a revision refused just %s its only screen closes',
    async (order) => {
      const cache = createAsyncCache<string>()
      const calls: { revision: number; held: PromiseWithResolvers<string> }[] = []
      const open = () =>
        renderHook(
          ({ revision }) =>
            useCachedAsync(
              cache,
              HOST,
              () => {
                const held = Promise.withResolvers<string>()
                calls.push({ revision, held })
                return held.promise
              },
              { revision }
            ),
          { initialProps: { revision: 0 } }
        )
      const stays = open()
      const moves = open()
      await act(async () => calls[0].held.resolve('at 0'))
      moves.rerender({ revision: 1 })
      if (order === 'after') {
        moves.unmount()
      }
      await act(async () => calls[1].held.reject(new Error(MARKER)))
      if (order === 'before') {
        moves.unmount()
      }
      expect(stays.result.current.read).toMatchObject({ value: 'at 0', stale: { retrying: false } })
      expect([...cache.entries.values()][0].fetcher).toBeNull()
      await act(async () => failureOf(stays.result.current).retry())
      stays.rerender({ revision: 0 })
      await act(async () => failureOf(stays.result.current).retry())
      expect(calls.map(({ revision }) => revision)).toEqual([0, 1])
    }
  )

  it('asks and waits for nothing of a revision whose screen has gone, whatever that left running', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, refuse } = heldFetcher()
    const open = () =>
      renderHook(({ revision }) => useCachedAsync(cache, HOST, fetcher, { revision }), {
        initialProps: { revision: 0 }
      })
    const stays = open()
    const moves = open()
    await answer(0, 'at 0')
    moves.rerender({ revision: 1 })
    await refuse(1)
    const { refresh, recheck } = moves.result.current
    act(() => void recheck().catch(() => {}))
    moves.unmount()
    act(() => failureOf(stays.result.current).retry())
    // Nor through the failure its next render gives it.
    stays.rerender({ revision: 0 })
    act(() => failureOf(stays.result.current).retry())
    expect(stays.result.current.read).toMatchObject({ stale: { retrying: false } })
    await refuse(2)
    act(() => void refresh())
    await refuse(3)
    expect([...cache.entries.values()][0].fetcher).toBeNull()
    act(() => failureOf(stays.result.current).retry())
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('asks again after another screen has dropped the load it would have joined', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, refuse } = heldFetcher()
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await refuse(0)
    act(() => void result.current.recheck().catch(() => {}))
    renderHook(() => useCachedAsync(cache, HOST, fetcher, { enabled: false }))
    act(() => failureOf(result.current).retry())
    expect(fetcher).toHaveBeenCalledTimes(3)
    await answer(2, 'back')
    expect(result.current.read).toMatchObject({ status: 'ready', value: 'back', refreshing: false })
  })

  it('is shared by the screens that stay at the revision that failed', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, refuse } = heldFetcher()
    const open = () =>
      renderHook(({ revision }) => useCachedAsync(cache, HOST, fetcher, { revision }), {
        initialProps: { revision: 0 }
      })
    const older = open()
    const leaves = open()
    const stays = open()
    await answer(0, 'at 0')
    leaves.rerender({ revision: 1 })
    stays.rerender({ revision: 1 })
    expect(fetcher).toHaveBeenCalledTimes(2)
    await refuse(1)
    const shared = failureOf(older.result.current)
    leaves.unmount()
    expect(failureOf(stays.result.current)).toBe(shared)
    act(() => shared.retry())
    expect(fetcher).toHaveBeenCalledTimes(3)
    await answer(2, 'at 1')
    expect(older.result.current.read).toMatchObject({ value: 'at 1', stale: null })
  })

  it('asks again after a load that failed before it gave a promise', async () => {
    const cache = createAsyncCache<string>()
    const held = Promise.withResolvers<string>()
    const thrown = new Error(MARKER)
    const fetcher = vi.fn((): Promise<string> => {
      if (fetcher.mock.calls.length === 1) {
        throw thrown
      }
      return held.promise
    })
    const { result } = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    await act(async () => {})
    expect(result.current.read).toMatchObject({ status: 'failed', failure: { retrying: false } })
    // The cache still takes that load for one that is out, so another screen sends none of its own.
    const second = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    expect(fetcher).toHaveBeenCalledOnce()
    expect(second.result.current).toMatchObject({ error: thrown, refreshing: false })
    const { retry } = failureOf(result.current)
    await act(async () => retry())
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(result.current.read).toMatchObject({ status: 'failed', failure: { retrying: true } })
    expect(result.current).toMatchObject({ error: thrown, refreshing: true })
    await act(async () => retry())
    await act(async () => held.resolve('back'))
    expect(fetcher).toHaveBeenCalledTimes(2)
    for (const screen of [result, second.result]) {
      expect(screen.current.read).toMatchObject({
        status: 'ready',
        value: 'back',
        stale: null,
        refreshing: false
      })
    }
  })

  it('asks nothing for a screen that stays at the revision another has left', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer, refuse } = heldFetcher()
    const open = () =>
      renderHook(({ revision }) => useCachedAsync(cache, HOST, fetcher, { revision }), {
        initialProps: { revision: 0 }
      })
    const stays = open()
    const moves = open()
    await refuse(0)
    const old = failureOf(stays.result.current)
    moves.rerender({ revision: 1 })
    act(() => old.retry())
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(stays.result.current.read).toMatchObject({ failure: { retrying: false } })
    await answer(1, 'after the change')
    expect(stays.result.current.read).toMatchObject({ value: 'after the change', stale: null })
  })

  it.each(['another key', 'another revision', 'off', 'unavailable', 'closed'])(
    'asks nothing in the layout cleanups of the commit that makes it %s',
    async (becomes) => {
      const cache = createAsyncCache<string>()
      const { calls, fetcher, refuse } = heldFetcher()
      const shown: { failure: ReadFailure | null } = { failure: null }
      const pressed = vi.fn()
      const pressOnLeaving = (): void => {
        pressed(shown.failure?.id)
        shown.failure?.retry()
      }
      type Props = { step: string; children?: ReactNode }
      function Child({ step }: Props): null {
        useLayoutEffect(() => pressOnLeaving, [step])
        return null
      }
      function Screen({ step, children }: Props): ReactNode {
        useLayoutEffect(() => pressOnLeaving, [step])
        const scope = { host: 'local', key: step === 'another key' ? 'b' : 'a' }
        const result = useCachedAsync(cache, scope, () => fetcher(), {
          enabled: step !== 'off',
          available: step !== 'unavailable',
          revision: step === 'another revision' ? 1 : 0
        })
        useLayoutEffect(() => pressOnLeaving, [step])
        shown.failure ??= shownFailure(result)
        return (
          <>
            <Child step={step} />
            {children}
          </>
        )
      }
      const view = render(<Screen step="open" />)
      await refuse(0)
      expect(shown.failure).not.toBeNull()
      if (becomes === 'closed') {
        view.unmount()
      } else {
        view.rerender(<Screen step={becomes} />)
      }
      expect(pressed).toHaveBeenCalledTimes(3)
      expect(new Set(pressed.mock.calls.flat())).toEqual(new Set([shown.failure?.id]))
      // Only what the new key or revision asks for itself.
      expect(calls).toHaveLength(becomes.startsWith('another') ? 2 : 1)
    }
  )

  it('asks nothing once the values were forgotten or the read is off', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, refuse } = heldFetcher()
    const { result, rerender } = renderHook(
      (options) => useCachedAsync(cache, HOST, fetcher, options),
      { initialProps: { enabled: true, available: true } }
    )
    await refuse(0)
    const failure = failureOf(result.current)
    rerender({ enabled: false, available: true })
    act(() => failure.retry())
    rerender({ enabled: true, available: false })
    act(() => failure.retry())
    expect(fetcher).toHaveBeenCalledOnce()
    rerender({ enabled: true, available: true })
    expect(fetcher).toHaveBeenCalledTimes(2)
    await refuse(1)
    const forgotten = failureOf(result.current)
    clearAsyncCache(cache)
    act(() => forgotten.retry())
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})

describe("the cache's own listeners", () => {
  it('are told only of what the separate fields show', async () => {
    const cache = createAsyncCache<string>()
    const { calls, fetcher } = heldFetcher()
    const { result, rerender } = renderHook(
      ({ revision }) => useCachedAsync(cache, HOST, fetcher, { revision }),
      { initialProps: { revision: 0 } }
    )
    const listener = vi.fn()
    const [listeners] = cache.listeners.values()
    expect(listeners.size).toBe(1)
    listeners.add(listener)
    await act(async () => calls[0].reject(null))
    expect(result.current.read).toMatchObject({ status: 'failed' })
    expect(listener).not.toHaveBeenCalled()
    rerender({ revision: 1 })
    await act(async () => calls[1].reject(undefined))
    expect(listener).toHaveBeenCalledOnce()
    expect(readFailureCause(failureOf(result.current))).toBeUndefined()
  })
})

describe('a read that cannot be asked now', () => {
  it('is away without a request, and asks once when it can be', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher()
    const { result, rerender } = renderHook(
      ({ available }) => useCachedAsync(cache, HOST, fetcher, { available }),
      { initialProps: { available: false } }
    )
    expect(result.current.read).toMatchObject({ status: 'away' })
    await act(() => result.current.refresh())
    await act(() => result.current.recheck())
    expect(fetcher).not.toHaveBeenCalled()
    rerender({ available: true })
    expect(fetcher).toHaveBeenCalledOnce()
    expect(result.current.read).toMatchObject({ status: 'loading' })
    await answer(0, 'here')
    rerender({ available: false })
    expect(Object.keys(result.current.read ?? {})).toEqual(['status'])
  })

  it('asks nothing through a refresh from before, and never ends what another screen waits for', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher()
    const stays = renderHook(() => useCachedAsync(cache, HOST, fetcher))
    const loses = renderHook(
      ({ available }) => useCachedAsync(cache, HOST, fetcher, { available }),
      { initialProps: { available: true } }
    )
    const { refresh, recheck } = loses.result.current
    loses.rerender({ available: false })
    await act(async () => {
      await refresh()
      await recheck()
    })
    renderHook(() => useCachedAsync(cache, HOST, fetcher, { available: false }))
    expect(fetcher).toHaveBeenCalledOnce()
    await answer(0, 'here')
    expect(stays.result.current.read).toMatchObject({ status: 'ready', value: 'here' })
    expect(loses.result.current.read).toMatchObject({ status: 'away' })
  })

  it('drops what nobody waits for any more', async () => {
    const cache = createAsyncCache<string>()
    const { fetcher, answer } = heldFetcher()
    const { result, rerender } = renderHook(
      ({ available }) => useCachedAsync(cache, HOST, fetcher, { available }),
      { initialProps: { available: true } }
    )
    rerender({ available: false })
    await answer(0, 'late')
    rerender({ available: true })
    expect(result.current.read).toMatchObject({ status: 'loading' })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('is null, not away, while the read is off', () => {
    const cache = createAsyncCache<string>()
    const { fetcher } = heldFetcher()
    const { result } = renderHook(() =>
      useCachedAsync(cache, HOST, fetcher, { enabled: false, available: false })
    )
    expect(result.current.read).toBeNull()
  })
})
