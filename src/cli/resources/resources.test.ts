import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cliJsonSnapshot,
  NATIVE_RESOURCES_SNAPSHOT
} from '../../shared/orchestration/resources-snapshot.fixture'
import type { HandlerContext } from '../dispatch/dispatch'
import {
  RESOURCES_HANDLERS,
  RESOURCES_METHOD,
  resourcesWatchOptions,
  watchResources
} from './resources'

type Flags = HandlerContext['flags']

function flags(entries: [string, string | boolean][]): Flags {
  return new Map(entries)
}

function fakeClient(call: (signal?: AbortSignal) => Promise<unknown> = async () => undefined) {
  const calls: { method: string; params: unknown }[] = []
  const client = {
    call: vi.fn(async (method: string, params?: unknown, options?: { signal?: AbortSignal }) => {
      calls.push({ method, params })
      await call(options?.signal)
      return {
        id: `req-${calls.length}`,
        ok: true,
        result: { ...NATIVE_RESOURCES_SNAPSHOT, timestamp: NATIVE_RESOURCES_SNAPSHOT.timestamp },
        _meta: { runtimeId: 'runtime-fixture' }
      }
    })
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler only calls client.call.
  return { client: client as unknown as HandlerContext['client'], calls }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('resourcesWatchOptions', () => {
  it('returns no watch plan without --watch and refuses watch-only flags', () => {
    expect(resourcesWatchOptions(flags([]))).toBeNull()
    expect(() => resourcesWatchOptions(flags([['interval', '1000']]))).toThrow('need --watch')
    expect(() => resourcesWatchOptions(flags([['count', '2']]))).toThrow('need --watch')
  })

  it('defaults the interval and keeps it within bounds', () => {
    expect(resourcesWatchOptions(flags([['watch', true]]))).toEqual({
      intervalMs: 2000,
      count: undefined
    })
    expect(
      resourcesWatchOptions(
        flags([
          ['watch', true],
          ['interval', '500'],
          ['count', '3']
        ])
      )
    ).toEqual({ intervalMs: 500, count: 3 })
    for (const interval of ['499', '60001', '0', 'soon']) {
      expect(() =>
        resourcesWatchOptions(
          flags([
            ['watch', true],
            ['interval', interval]
          ])
        )
      ).toThrow()
    }
  })
})

describe('watchResources', () => {
  it('prints one JSON response per line and stops after --count samples', async () => {
    vi.useFakeTimers()
    try {
      const { client, calls } = fakeClient()
      const lines: string[] = []
      const done = watchResources(
        client,
        true,
        { intervalMs: 1000, count: 3 },
        { write: (text) => lines.push(text), tty: false, signal: new AbortController().signal }
      )
      await vi.advanceTimersByTimeAsync(5000)
      await done
      expect(calls).toEqual(
        Array.from({ length: 3 }, () => ({ method: RESOURCES_METHOD, params: undefined }))
      )
      expect(lines).toHaveLength(3)
      for (const line of lines) {
        expect(line.endsWith('\n')).toBe(true)
        expect(cliJsonSnapshot(line)).toEqual(NATIVE_RESOURCES_SNAPSHOT)
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('redraws in place on a terminal and stops cleanly when interrupted between samples', async () => {
    const { client, calls } = fakeClient()
    const controller = new AbortController()
    const frames: string[] = []
    const done = watchResources(
      client,
      false,
      { intervalMs: 60_000, count: undefined },
      {
        write: (text) => {
          frames.push(text)
          controller.abort()
        },
        tty: true,
        signal: controller.signal
      }
    )
    await expect(done).resolves.toBeUndefined()
    expect(calls).toHaveLength(1)
    expect(frames[0].startsWith('\u001b[H\u001b[2J')).toBe(true)
    expect(frames[0]).toContain('Slots     2 of 6 in use · 4 available')
  })

  it('stops cleanly when interrupted while a sample is in flight, and surfaces other failures', async () => {
    const controller = new AbortController()
    const { client } = fakeClient(
      (signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          controller.abort()
        })
    )
    const write = vi.fn()
    await expect(
      watchResources(
        client,
        false,
        { intervalMs: 500, count: undefined },
        {
          write,
          tty: false,
          signal: controller.signal
        }
      )
    ).resolves.toBeUndefined()
    expect(write).not.toHaveBeenCalled()

    const failing = fakeClient(async () => {
      throw new Error('runtime unavailable')
    })
    await expect(
      watchResources(
        failing.client,
        false,
        { intervalMs: 500, count: undefined },
        {
          write,
          tty: false,
          signal: new AbortController().signal
        }
      )
    ).rejects.toThrow('runtime unavailable')
  })
})

describe('knotport resources', () => {
  it('prints the RPC envelope with --json and removes its signal handlers after a watch', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const { client } = fakeClient()
    await RESOURCES_HANDLERS.resources({ client, json: true, flags: flags([]), cwd: '/' })
    expect(cliJsonSnapshot(String(log.mock.calls[0][0]))).toEqual(NATIVE_RESOURCES_SNAPSHOT)

    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const before = process.listenerCount('SIGINT')
    await RESOURCES_HANDLERS.resources({
      client,
      json: true,
      flags: flags([
        ['watch', true],
        ['count', '1']
      ]),
      cwd: '/'
    })
    expect(write).toHaveBeenCalledTimes(1)
    expect(process.listenerCount('SIGINT')).toBe(before)
  })
})
