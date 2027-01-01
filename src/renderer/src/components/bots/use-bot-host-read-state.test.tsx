// @vitest-environment happy-dom
import { StrictMode, useLayoutEffect, type ReactNode } from 'react'
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import {
  readFailureCause,
  type ReadFailure,
  type ReadState
} from '@/lib/read-state/make-read-state'
import type { Bot } from '../../../../shared/bot-types'
import { fixtureCos } from '../../component-fixtures/fixture-bot-panel'
import type { BotCacheGuard } from './bot-host-read-contract'
import { createBotHostRead } from './bot-host-read-store'
import { useBotHostReadState } from './use-bot-host-read-state'

const request = vi.hoisted(() => vi.fn())
vi.mock('./bot-read-authority', () => ({ callBotRpcWithAuthority: request }))

type Value = { n: number }
type Reply = { result: Value }

const MARKER = 'ECONNREFUSED 10.0.0.7:4317'
const BOT: Bot = { ...fixtureCos, id: 'read-state-test' }
const OTHER: Bot = { ...fixtureCos, id: 'read-state-other' }

let calls: PromiseWithResolvers<Reply>[] = []

beforeEach(() => {
  calls = []
  request.mockReset().mockImplementation(() => {
    const next = Promise.withResolvers<Reply>()
    calls.push(next)
    return next.promise
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const answer = (index: number, n: number): Promise<void> =>
  act(async () => calls[index].resolve({ result: { n } }))
const refuse = (index: number): Promise<void> =>
  act(async () => calls[index].reject(new Error(MARKER)))

function store(keepLast: boolean | BotCacheGuard<Value> = false) {
  return createBotHostRead<Value>('test', (value) => value, 'failed', ['chats'], 0, keepLast)
}

type State = ReturnType<typeof useBotHostReadState<Value>>

function shownFailure({ read }: { read: ReadState<unknown> | null }): ReadFailure | null {
  return read?.status === 'failed' ? read.failure : read?.status === 'ready' ? read.stale : null
}

function failureOf(result: State): ReadFailure {
  const failure = shownFailure(result)
  if (!failure) {
    throw new Error(`No failure in a read that is ${result.read?.status ?? 'off'}`)
  }
  return failure
}

/** What one render says twice: in `read`, and in the fields beside it. */
type Frame = { read: string | null; value: Value | null; stale: boolean } & Pick<
  State,
  'state' | 'refreshFailed'
>

/** The hook for one bot at a time. Every render in which the two differ is kept in `differs`. */
function open(read: ReturnType<typeof store>, initial: Bot | null = BOT) {
  const frames: Frame[] = []
  const differs: Frame[] = []
  const view = renderHook(
    ({ bot }) => {
      const result = useBotHostReadState(read, bot)
      const { state, refreshFailed } = result
      const frame: Frame = {
        read: result.read?.status ?? null,
        value: result.read?.status === 'ready' ? result.read.value : null,
        stale: result.read?.status === 'ready' && result.read.stale !== null,
        state,
        refreshFailed
      }
      frames.push(frame)
      const value = bot ? read.snapshot(botRefKey(bot)) : null
      if (
        frame.read !== (bot ? state : null) ||
        frame.value !== value ||
        frame.stale !== refreshFailed
      ) {
        differs.push(frame)
      }
      expect(JSON.stringify(result.read)).not.toContain(MARKER)
      return result
    },
    { initialProps: { bot: initial } }
  )
  return { ...view, frames, differs }
}

const ask = (read: ReturnType<typeof store>, bot: Bot = BOT): Promise<void> =>
  act(async () => read.request(bot))

describe('the read of useBotHostReadState', () => {
  it('is loading, then ready, and marks the value a failed re-read kept', async () => {
    const read = store()
    const { result, differs } = open(read)
    expect(result.current.read).toMatchObject({ status: 'loading' })
    await ask(read)
    expect(result.current.read).toMatchObject({ status: 'loading' })
    await answer(0, 1)
    expect(result.current.read).toMatchObject({ status: 'ready', value: { n: 1 }, stale: null })
    await ask(read)
    // The store's own re-read stays silent while nothing has failed.
    expect(result.current.read).toMatchObject({ stale: null, refreshing: false })
    await refuse(1)
    expect(result.current.read).toMatchObject({
      status: 'ready',
      value: { n: 1 },
      stale: { retrying: false }
    })
    await ask(read)
    await answer(2, 2)
    expect(result.current.read).toMatchObject({ value: { n: 2 }, stale: null, refreshing: false })
    expect(differs).toEqual([])
  })

  it('is failed after a refused first read, for every surface that shows the bot', async () => {
    const read = store()
    const { result, differs } = open(read)
    const second = open(read)
    await ask(read)
    await refuse(0)
    const failure = failureOf(result.current)
    expect(result.current.read?.status).toBe('failed')
    expect(failureOf(second.result.current)).toBe(failure)
    expect(readFailureCause(failure)).toEqual(new Error(MARKER))
    await ask(read)
    await refuse(1)
    const next = failureOf(result.current)
    expect(next.id).not.toBe(failure.id)
    expect(failureOf(second.result.current)).toBe(next)
    expect([...differs, ...second.differs]).toEqual([])
  })

  it('tells only who shows `read` of another failure in a row', async () => {
    const read = store()
    const { result } = open(read)
    const listener = vi.fn()
    read.subscribe(BOT, listener)
    await ask(read)
    await refuse(0)
    expect(listener).toHaveBeenCalledTimes(1)
    const { id } = failureOf(result.current)
    await ask(read)
    await refuse(1)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(failureOf(result.current).id).not.toBe(id)
  })

  it('has no answer without a bot, and never shows one bot under another', async () => {
    const read = store()
    const { result, rerender, differs } = open(read, null)
    expect(result.current.read).toBeNull()
    rerender({ bot: BOT })
    await ask(read)
    await refuse(0)
    rerender({ bot: OTHER })
    expect(result.current.read).toMatchObject({ status: 'loading' })
    rerender({ bot: null })
    expect(result.current.read).toBeNull()
    expect(differs).toEqual([])
  })

  it('stays the same object while a silent read comes and goes', async () => {
    const read = store()
    const { result } = open(read)
    await ask(read)
    await answer(0, 1)
    const before = result.current.read
    await ask(read)
    expect(result.current.pending).toBe(true)
    expect(result.current.read).toBe(before)
    await answer(1, 1)
    expect(result.current.pending).toBe(false)
    expect(result.current.read).toBe(before)
  })

  it('is not being asked again while a hidden window only owes a read', async () => {
    const read = store()
    const { result } = open(read)
    await ask(read)
    await refuse(0)
    act(() => read.noteMissed(BOT))
    expect(result.current.pending).toBe(true)
    expect(failureOf(result.current).retrying).toBe(false)
    await ask(read)
    expect(failureOf(result.current).retrying).toBe(true)
  })
})

describe("the retry of a bot's failed read", () => {
  it('asks once for that bot, in whichever turn it is pressed again', async () => {
    const read = store()
    const { result } = open(read)
    await ask(read)
    await refuse(0)
    const failure = failureOf(result.current)
    await act(async () => {
      failure.retry()
      failure.retry()
    })
    expect(request).toHaveBeenCalledTimes(2)
    expect(request).toHaveBeenLastCalledWith({ hostId: BOT.hostId, id: BOT.id }, 'test', {
      botId: BOT.id
    })
    expect(failureOf(result.current)).toMatchObject({ id: failure.id, retrying: true })
    await act(async () => failure.retry())
    await act(async () => failureOf(result.current).retry())
    // Nothing was queued behind the one that is out, so nothing can undo what it brings.
    await answer(1, 1)
    expect(result.current.read).toMatchObject({ status: 'ready', value: { n: 1 }, stale: null })
    await act(async () => failure.retry())
    expect(request).toHaveBeenCalledTimes(2)
    expect(read.pending(botRefKey(BOT))).toBe(false)
  })

  it('ends with its surface, also when the same bot is opened again', async () => {
    const read = store()
    const { result, rerender, unmount } = open(read)
    await ask(read)
    await refuse(0)
    const old = failureOf(result.current)
    rerender({ bot: OTHER })
    await act(async () => old.retry())
    rerender({ bot: BOT })
    await act(async () => old.retry())
    expect(request).toHaveBeenCalledOnce()
    await ask(read)
    await refuse(1)
    const last = failureOf(result.current)
    unmount()
    await act(async () => last.retry())
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('works for the surfaces that stay when one of them closes', async () => {
    const read = store()
    const leaves = open(read)
    const stays = open(read)
    await ask(read)
    await refuse(0)
    leaves.unmount()
    await act(async () => failureOf(stays.result.current).retry())
    expect(request).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['another bot', OTHER],
    ['no bot', null],
    ['closed', undefined]
  ])('asks nothing in the layout cleanups of the commit to %s', async (_name, next) => {
    const read = store()
    // Another holder keeps the entry, so only the closed surface can be what stops the retry.
    read.subscribe(BOT, () => {})
    const shown: { failure: ReadFailure | null } = { failure: null }
    const pressed = vi.fn()
    const pressOnLeaving = (): void => {
      pressed(shown.failure?.id)
      shown.failure?.retry()
    }
    function Child({ bot }: { bot: Bot | null }): null {
      useLayoutEffect(() => pressOnLeaving, [bot])
      return null
    }
    function Screen({ bot }: { bot: Bot | null }): ReactNode {
      useLayoutEffect(() => pressOnLeaving, [bot])
      const result = useBotHostReadState(read, bot)
      shown.failure ??= shownFailure(result)
      return <Child bot={bot} />
    }
    const view = render(<Screen bot={BOT} />)
    await ask(read)
    await refuse(0)
    await act(async () => {
      if (next === undefined) {
        view.unmount()
      } else {
        view.rerender(<Screen bot={next} />)
      }
    })
    expect(shown.failure).not.toBeNull()
    expect(pressed).toHaveBeenCalledTimes(2)
    expect(new Set(pressed.mock.calls.flat())).toEqual(new Set([shown.failure?.id]))
    expect(request).toHaveBeenCalledOnce()
  })
})

describe('a read that shows a value before it ends', () => {
  it('has that value in `read` at once, and the newest landed one after a null', async () => {
    const steps: PromiseWithResolvers<Value | null>[] = []
    const read = createBotHostRead<Value | null>(
      'test',
      (value) => value,
      'failed',
      ['chats'],
      0,
      true,
      {
        partsOf: () => null,
        maxParts: 0,
        load: async (_bot, _previous, _ask, show) => {
          const step = Promise.withResolvers<Value | null>()
          steps.push(step)
          show({ n: steps.length })
          return step.promise
        }
      }
    )
    const open = () => renderHook(() => useBotHostReadState(read, BOT))
    const { result, unmount } = open()
    await act(async () => read.request(BOT))
    expect(result.current.read).toMatchObject({ status: 'ready', value: { n: 1 } })
    await act(async () => steps[0].resolve({ n: 10 }))
    expect(result.current.read).toMatchObject({ status: 'ready', value: { n: 10 } })
    await act(async () => read.request(BOT))
    await act(async () => steps[1].resolve(null))
    expect(result.current.read).toMatchObject({ status: 'loading' })
    unmount()
    expect(open().result.current.read).toMatchObject({ status: 'ready', value: { n: 10 } })
  })
})

// The fields beside `read` keep what they have always done here; `read` is right.
describe("a bot's read and the separate fields differ only", () => {
  it('over a value kept from a visit whose last read failed', async () => {
    const read = store(true)
    const first = open(read)
    await ask(read)
    await answer(0, 1)
    await ask(read)
    await refuse(1)
    const old = failureOf(first.result.current)
    first.unmount()
    await act(async () => old.retry())
    expect(request).toHaveBeenCalledTimes(2)
    const { result, differs } = open(read)
    expect(result.current).toMatchObject({
      read: { status: 'ready', value: { n: 1 }, stale: { id: old.id, retrying: false } },
      state: 'ready',
      refreshFailed: false,
      landed: false
    })
    expect(differs).toHaveLength(1)
    await act(async () => old.retry())
    expect(request).toHaveBeenCalledTimes(2)
    await act(async () => failureOf(result.current).retry())
    expect(request).toHaveBeenCalledTimes(3)
    await answer(2, 2)
    expect(result.current.read).toMatchObject({ value: { n: 2 }, stale: null })
  })

  it('over such a value while React runs the effects twice', async () => {
    const read = store(true)
    const first = open(read)
    await ask(read)
    await answer(0, 1)
    await ask(read)
    await refuse(1)
    first.unmount()
    const { result } = renderHook(() => useBotHostReadState(read, BOT), { wrapper: StrictMode })
    await act(async () => failureOf(result.current).retry())
    expect(request).toHaveBeenCalledTimes(3)
  })

  describe.each([0, false, ''])(
    'for a value that is %j, which the fields take for none',
    (value) => {
      type Any = number | boolean | string
      const pick = ({ n }: Value): Any => [7, value, 8][n]
      const openOn = (read: ReturnType<typeof createBotHostRead<Any>>) =>
        renderHook(() => useBotHostReadState(read, BOT))
      const readFrom = async (
        read: ReturnType<typeof createBotHostRead<Any>>,
        n: number | null
      ): Promise<void> => {
        await act(async () => read.request(BOT))
        await (n === null ? refuse(calls.length - 1) : answer(calls.length - 1, n))
      }
      const kept = { status: 'ready', value }

      it('while it shows', async () => {
        const read = createBotHostRead<Any>('test', pick, 'failed', ['chats'])
        const { result, unmount } = openOn(read)
        expect(result.current.read).toMatchObject({ status: 'loading' })
        await readFrom(read, 1)
        expect(result.current).toMatchObject({ read: { ...kept, stale: null }, state: 'loading' })
        await readFrom(read, null)
        expect(result.current).toMatchObject({
          read: { ...kept, stale: { retrying: false } },
          state: 'failed',
          refreshFailed: false
        })
        unmount()
        // This store keeps nothing.
        expect(openOn(read).result.current.read).toMatchObject({ status: 'loading' })
      })

      it('when it opens again after such an answer', async () => {
        const read = createBotHostRead<Any>('test', pick, 'failed', ['chats'], 0, true)
        const first = openOn(read)
        await readFrom(read, 0)
        await readFrom(read, 1)
        first.unmount()
        const next = openOn(read)
        // The fields go back to the answer before.
        expect(next.result.current).toMatchObject({
          read: { ...kept, stale: null },
          state: 'ready'
        })
        expect(read.snapshot(botRefKey(BOT))).toBe(7)
        await readFrom(read, 2)
        next.unmount()
        expect(openOn(read).result.current.read).toMatchObject({ value: 8, stale: null })
      })

      it('until the host or the store drops what it kept', async () => {
        let invalidate: Parameters<BotCacheGuard<Any>['watch']>[0] = () => {}
        const denied = new Error('forbidden')
        const guard: BotCacheGuard<Any> = {
          discardOnError: (error) => error === denied,
          watch: (run) => {
            invalidate = run
          }
        }
        const drop = vi.fn(() => true)
        const ends = [
          () => act(async () => invalidate(drop, true)),
          async () => {
            await act(async () => read.request(BOT))
            await act(async () => calls.at(-1)?.reject(denied))
          }
        ]
        let read = createBotHostRead<Any>('test', pick, 'failed', ['chats'], 0, guard)
        for (const end of ends) {
          read = createBotHostRead<Any>('test', pick, 'failed', ['chats'], 0, guard)
          const view = openOn(read)
          await readFrom(read, 0)
          await readFrom(read, 1)
          await end()
          expect(view.result.current.read).not.toHaveProperty('value')
          view.unmount()
          expect(openOn(read).result.current.read).toMatchObject({ status: 'loading' })
          cleanup()
        }
        // The same while no surface shows it, with nothing but that answer kept.
        read = createBotHostRead<Any>('test', pick, 'failed', ['chats'], 0, guard)
        const last = openOn(read)
        await readFrom(read, 1)
        last.unmount()
        drop.mockClear()
        await act(async () => invalidate(drop, true))
        expect(openOn(read).result.current.read).toMatchObject({ status: 'loading' })
        // Whoever decides what to drop is asked only about what the store itself has kept.
        expect(drop).not.toHaveBeenCalled()
        // Nor does it come back when only it was to go, and not the one before.
        cleanup()
        const again = openOn(read)
        await readFrom(read, 0)
        await readFrom(read, 1)
        await act(async () => invalidate((_key, held) => held === value, true))
        again.unmount()
        expect(openOn(read).result.current.read).toMatchObject({ status: 'ready', value: 7 })
      })

      it('for as many bots as the store keeps', async () => {
        const read = createBotHostRead<Any>('test', pick, 'failed', ['chats'], 0, 1)
        for (const bot of [BOT, OTHER]) {
          const { unmount } = renderHook(() => useBotHostReadState(read, bot))
          await act(async () => read.request(bot))
          await answer(calls.length - 1, 1)
          unmount()
        }
        expect(openOn(read).result.current.read).toMatchObject({ status: 'loading' })
        const other = renderHook(() => useBotHostReadState(read, OTHER))
        expect(other.result.current.read).toMatchObject(kept)
      })

      it('when it opens again after a refusal', async () => {
        const read = createBotHostRead<Any>('test', pick, 'failed', ['chats'], 0, true)
        const first = openOn(read)
        await readFrom(read, 1)
        await readFrom(read, null)
        const { id } = shownFailure(first.result.current) ?? {}
        expect(id).toBeDefined()
        first.unmount()
        const { result } = openOn(read)
        expect(result.current).toMatchObject({
          read: { ...kept, stale: { id, retrying: false } },
          state: 'loading'
        })
        await act(async () => shownFailure(result.current)?.retry())
        await answer(2, 2)
        expect(result.current.read).toMatchObject({ value: 8, stale: null })
      })
    }
  )

  it('once its bot is gone, when no read failed and none can be asked', async () => {
    let invalidate: Parameters<BotCacheGuard<Value>['watch']>[0] = () => {}
    const read = store({
      discardOnError: () => false,
      watch: (run) => {
        invalidate = run
      }
    })
    const { result } = open(read)
    await ask(read)
    await answer(0, 1)
    await ask(read)
    await refuse(1)
    const failure = failureOf(result.current)
    await act(async () => invalidate(() => true, false))
    expect(result.current).toMatchObject({ read: { status: 'away' }, state: 'failed' })
    expect(Object.keys(result.current.read ?? {})).toEqual(['status'])
    await act(async () => failure.retry())
    expect(request).toHaveBeenCalledTimes(2)
    // One that is only out of date is read again.
    await ask(read)
    await answer(2, 2)
    expect(result.current.read).toMatchObject({ status: 'ready', value: { n: 2 } })
    await act(async () => invalidate(() => true, true))
    expect(result.current.read).toMatchObject({ status: 'loading' })
  })
})
