// @vitest-environment happy-dom
import { StrictMode, useLayoutEffect, type ReactNode } from 'react'
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFailureCause, type ReadFailure } from '@/lib/read-state/make-read-state'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { announceConnectionsChange } from './connections-changed'
import { useHostRead, type HostRead } from './use-host-read'

const call = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: call }))

const MARKER = 'ECONNREFUSED 10.0.0.7:4317'
const LOCAL: SettingsHostScope = { target: { kind: 'local' }, available: true }
const SERVER: SettingsHostScope = {
  target: { kind: 'environment', environmentId: 'server' },
  available: true
}
const AWAY: SettingsHostScope = { ...SERVER, available: false }

type Rows = string[] | null

let calls: PromiseWithResolvers<Rows>[] = []

beforeEach(() => {
  calls = []
  call.mockReset().mockImplementation(() => {
    const next = Promise.withResolvers<Rows>()
    calls.push(next)
    return next.promise
  })
})
afterEach(cleanup)

const answer = (index: number, value: Rows): Promise<void> =>
  act(async () => calls[index].resolve(value))
const refuse = (index: number): Promise<void> =>
  act(async () => calls[index].reject(new Error(MARKER)))

function shownFailure({ read }: HostRead<string[]>): ReadFailure | null {
  return read.status === 'failed' ? read.failure : read.status === 'ready' ? read.stale : null
}

function failureOf(result: HostRead<string[]>): ReadFailure {
  const failure = shownFailure(result)
  if (!failure) {
    throw new Error(`No failure in a read that is ${result.read.status}`)
  }
  return failure
}

/** What a render shows, in values the test can write down. */
type Frame = {
  host: SettingsHostScope
  read: string
  value: Rows | undefined
  data: Rows
  failed: boolean
}

const frameOf = (host: SettingsHostScope, { read, data, failed }: HostRead<string[]>): Frame => ({
  host,
  read: read.status,
  value: read.status === 'ready' ? read.value : undefined,
  data,
  failed
})

/** Whether `read` and the fields beside it say the same. */
function agrees({ host, read, value, data, failed }: Frame, failing: boolean): boolean {
  const away = (read === 'away') === !host.available
  const known = (read === 'ready') === (data !== null) && (value ?? null) === data
  return away && known && failing === failed
}

/** The hook on one host at a time. Every render in which the two differ is kept in `differs`. */
function open(initial: SettingsHostScope) {
  const frames: Frame[] = []
  const differs: Frame[] = []
  const view = renderHook(
    ({ scope }) => {
      const result = useHostRead<string[]>(scope, 'things.list')
      const frame = frameOf(scope, result)
      frames.push(frame)
      if (!agrees(frame, shownFailure(result) !== null)) {
        differs.push(frame)
      }
      expect(JSON.stringify(result.read)).not.toContain(MARKER)
      return result
    },
    { initialProps: { scope: initial } }
  )
  return { ...view, frames, differs }
}

describe('the read of useHostRead', () => {
  it('is loading, then ready, and ready with the kept value after a failed check', async () => {
    const { result, differs } = open(LOCAL)
    expect(result.current).toMatchObject({ read: { status: 'loading' }, data: null, failed: false })
    await answer(0, [])
    expect(result.current).toMatchObject({ read: { status: 'ready', value: [], stale: null } })
    act(() => announceConnectionsChange())
    expect(result.current.read).toMatchObject({ refreshing: false })
    await refuse(1)
    expect(result.current).toMatchObject({
      read: { status: 'ready', value: [], stale: { retrying: false } },
      data: [],
      failed: true
    })
    act(() => announceConnectionsChange())
    await answer(2, ['a'])
    expect(result.current).toMatchObject({
      read: { status: 'ready', value: ['a'], stale: null },
      data: ['a'],
      failed: false
    })
    expect(differs).toEqual([])
  })

  it('marks a reload someone asked for, and stops once it is overtaken', async () => {
    const { result, differs } = open(LOCAL)
    await answer(0, ['a'])
    act(() => void result.current.reload())
    expect(result.current.read).toMatchObject({ refreshing: true })
    act(() => result.current.replace((rows) => [...rows, 'b']))
    expect(result.current.read).toMatchObject({ value: ['a', 'b'], refreshing: false })
    await answer(1, ['late'])
    expect(result.current.data).toEqual(['a', 'b'])
    expect(result.current.read).toMatchObject({ value: ['a', 'b'] })
    expect(differs).toEqual([])
  })

  it('keeps the newest answer when an older one lands or fails late', async () => {
    const { result, differs } = open(LOCAL)
    act(() => void result.current.reload())
    act(() => void result.current.reload())
    await answer(2, ['newest'])
    await answer(0, ['oldest'])
    await refuse(1)
    expect(result.current.read).toMatchObject({ value: ['newest'], stale: null })
    expect(differs).toEqual([])
  })

  it('is away without a request, and asks once when the host is there', async () => {
    const { result, rerender } = open(AWAY)
    expect(result.current.read.status).toBe('away')
    expect(call).not.toHaveBeenCalled()
    rerender({ scope: SERVER })
    expect(call).toHaveBeenCalledOnce()
    await answer(0, ['here'])
    rerender({ scope: AWAY })
    expect(Object.keys(result.current.read)).toEqual(['status'])
    rerender({ scope: SERVER })
    expect(result.current.read.status).toBe('loading')
  })

  it('stays the same object, without another render, while nothing about it changes', async () => {
    const { result, rerender, frames } = open(LOCAL)
    await answer(0, ['a'])
    const before = result.current.read
    const rendered = frames.length
    act(() => announceConnectionsChange())
    expect(frames).toHaveLength(rendered)
    rerender({ scope: LOCAL })
    expect(result.current.read).toBe(before)
  })
})

describe('the retry of a failed host read', () => {
  it('asks once for what failed, in whichever turn it is pressed again', async () => {
    const { result } = open(LOCAL)
    await refuse(0)
    const failure = failureOf(result.current)
    expect(result.current.read.status).toBe('failed')
    expect(readFailureCause(failure)).toEqual(new Error(MARKER))
    act(() => {
      failure.retry()
      failure.retry()
    })
    act(() => failure.retry())
    act(() => failureOf(result.current).retry())
    expect(call).toHaveBeenCalledTimes(2)
    expect(failureOf(result.current)).toMatchObject({ id: failure.id, retrying: true })
    await refuse(1)
    const next = failureOf(result.current)
    expect(next).toMatchObject({ retrying: false })
    expect(next.id).not.toBe(failure.id)
    // Its place was taken, so it has nothing left to ask.
    act(() => failure.retry())
    expect(call).toHaveBeenCalledTimes(2)
    act(() => next.retry())
    await answer(2, ['back'])
    act(() => next.retry())
    expect(call).toHaveBeenCalledTimes(3)
    expect(result.current.read).toMatchObject({ value: ['back'], stale: null })
  })

  it('waits for a silent check already out, and still runs when one overtakes it', async () => {
    const { result } = open(LOCAL)
    await refuse(0)
    const failure = failureOf(result.current)
    act(() => announceConnectionsChange())
    expect(failureOf(result.current).retrying).toBe(false)
    act(() => failure.retry())
    expect(call).toHaveBeenCalledTimes(2)
    expect(failureOf(result.current).retrying).toBe(true)
    act(() => announceConnectionsChange())
    expect(call).toHaveBeenCalledTimes(3)
    expect(failureOf(result.current).retrying).toBe(true)
    act(() => failure.retry())
    expect(call).toHaveBeenCalledTimes(3)
    await answer(1, ['overtaken'])
    expect(result.current.read.status).toBe('failed')
    await answer(2, ['newest'])
    expect(result.current.read).toMatchObject({ value: ['newest'], stale: null })
  })

  it('ends with its host, also when the same host is opened again', async () => {
    const { result, rerender, unmount } = open(LOCAL)
    await refuse(0)
    const old = failureOf(result.current)
    rerender({ scope: SERVER })
    act(() => old.retry())
    expect(call).toHaveBeenCalledTimes(2)
    rerender({ scope: LOCAL })
    act(() => old.retry())
    expect(call).toHaveBeenCalledTimes(3)
    expect(result.current.read.status).toBe('loading')
    await refuse(2)
    const last = failureOf(result.current)
    rerender({ scope: { ...LOCAL, available: false } })
    act(() => last.retry())
    unmount()
    act(() => last.retry())
    expect(call).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['another host', SERVER, 2],
    ['away', { ...LOCAL, available: false }, 1],
    ['closed', null, 1]
  ])('asks nothing in the layout cleanups of the commit to %s', async (_name, next, asked) => {
    const shown: { failure: ReadFailure | null } = { failure: null }
    const pressed = vi.fn()
    const pressOnLeaving = (): void => {
      pressed(shown.failure?.id)
      shown.failure?.retry()
    }
    function Child({ scope }: { scope: SettingsHostScope }): null {
      useLayoutEffect(() => pressOnLeaving, [scope])
      return null
    }
    function Screen({ scope }: { scope: SettingsHostScope }): ReactNode {
      useLayoutEffect(() => pressOnLeaving, [scope])
      const result = useHostRead<string[]>(scope, 'things.list')
      shown.failure ??= shownFailure(result)
      return <Child scope={scope} />
    }
    const view = render(<Screen scope={LOCAL} />)
    await refuse(0)
    if (next) {
      view.rerender(<Screen scope={next} />)
    } else {
      view.unmount()
    }
    expect(pressed).toHaveBeenCalledTimes(2)
    expect(new Set(pressed.mock.calls.flat())).toEqual(new Set([shown.failure?.id]))
    expect(shown.failure).not.toBeNull()
    expect(call).toHaveBeenCalledTimes(asked)
  })

  it('works after React has run the effects twice', async () => {
    const { result } = renderHook(() => useHostRead<string[]>(LOCAL, 'things.list'), {
      wrapper: StrictMode
    })
    await refuse(calls.length - 1)
    const before = calls.length
    act(() => failureOf(result.current).retry())
    expect(calls).toHaveLength(before + 1)
  })
})

// `data` and `failed` keep what they have always done here; `read` is right.
describe('the read and the separate fields differ only', () => {
  it("in the first render after a switch, which still has the last host's fields", async () => {
    const { result, rerender, frames, differs } = open(LOCAL)
    await answer(0, ['local'])
    act(() => void result.current.reload())
    await refuse(1)
    const before = frames.length
    rerender({ scope: SERVER })
    const left = { value: undefined, data: ['local'], failed: true }
    expect(frames[before]).toEqual({ host: SERVER, read: 'loading', ...left })
    expect(frames.at(-1)).toMatchObject({ read: 'loading', data: null, failed: false })
    await answer(2, ['server'])
    rerender({ scope: AWAY })
    expect(differs).toEqual([
      { host: SERVER, read: 'loading', ...left },
      { host: AWAY, read: 'away', value: undefined, data: ['server'], failed: false }
    ])
  })

  it('after a reload left over from another host, whose answer the fields take', async () => {
    const { result, rerender } = open(LOCAL)
    await answer(0, ['local'])
    const { reload } = result.current
    rerender({ scope: SERVER })
    act(() => void reload())
    expect(call.mock.calls.map(([target]) => target)).toEqual([
      LOCAL.target,
      SERVER.target,
      LOCAL.target
    ])
    await answer(1, ['server'])
    expect(result.current).toMatchObject({ data: null, read: { value: ['server'], stale: null } })
    await answer(2, ['local again'])
    expect(result.current).toMatchObject({
      data: ['local again'],
      read: { value: ['server'], stale: null }
    })
  })

  it('after a reload while the host is away', async () => {
    const { result } = open(AWAY)
    act(() => void result.current.reload())
    expect(call).toHaveBeenCalledOnce()
    await answer(0, ['there after all'])
    expect(result.current).toMatchObject({ data: ['there after all'], read: { status: 'away' } })
  })

  it('after an answer of null, which the fields take for none yet', async () => {
    const { result } = open(LOCAL)
    await answer(0, null)
    expect(result.current).toMatchObject({
      data: null,
      failed: false,
      read: { status: 'ready', value: null }
    })
  })

  it('after a change made before the first answer, which then reaches only `read`', async () => {
    const { result } = open(LOCAL)
    const change = vi.fn((rows: string[]) => [...rows, 'b'])
    act(() => result.current.replace(change))
    expect(change).not.toHaveBeenCalled()
    await answer(0, ['a'])
    expect(result.current).toMatchObject({ data: null, read: { status: 'ready', value: ['a'] } })
  })
  it('after a change to rows left over from another host, which only `data` has', async () => {
    const { result, rerender } = open(LOCAL)
    await answer(0, ['local'])
    const { reload } = result.current
    rerender({ scope: SERVER })
    await answer(1, ['server'])
    act(() => void reload())
    await answer(2, ['local again'])
    const change = vi.fn((rows: string[]) => [...rows, 'b'])
    act(() => result.current.replace(change))
    expect(change.mock.calls).toEqual([[['local again']]])
    expect(result.current).toMatchObject({
      data: ['local again', 'b'],
      read: { status: 'ready', value: ['server'] }
    })
  })

  it('after a change while only `read` has an answer, which has nothing to change', async () => {
    const { result } = open(LOCAL)
    const change = vi.fn((rows: string[]) => [...rows, 'b'])
    act(() => result.current.replace(change))
    await answer(0, ['a'])
    act(() => result.current.replace(change))
    expect(change).not.toHaveBeenCalled()
    expect(result.current).toMatchObject({ data: null, read: { status: 'ready', value: ['a'] } })
  })
})

describe('replace', () => {
  it('runs the change once, and keeps it in `read` when another host takes `data`', async () => {
    const { result, rerender } = open(LOCAL)
    await answer(0, ['local'])
    const { reload } = result.current
    rerender({ scope: SERVER })
    await answer(1, ['server'])
    const change = vi.fn((rows: string[]) => [...rows, 'b'])
    act(() => result.current.replace(change))
    expect(change.mock.calls).toEqual([[['server']]])
    expect(result.current.read).toMatchObject({ status: 'ready', value: ['server', 'b'] })
    expect(result.current.read).toHaveProperty('value', result.current.data)
    act(() => void reload())
    await answer(2, ['local again'])
    expect(result.current).toMatchObject({
      data: ['local again'],
      read: { status: 'ready', value: ['server', 'b'] }
    })
  })
})
