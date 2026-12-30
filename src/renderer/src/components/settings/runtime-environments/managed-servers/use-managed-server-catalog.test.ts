// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest'
import type { KnotportdManagedPendingMigrationRow } from '../../../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import type { SshTarget } from '../../../../../../shared/remote-runtime/ssh/ssh-types'
import { useManagedServerCatalog } from './use-managed-server-catalog'

const listTargets = vi.hoisted(() => vi.fn<() => Promise<SshTarget[]>>())
const listPendingMigrations = vi.hoisted(() =>
  vi.fn<() => Promise<KnotportdManagedPendingMigrationRow[]>>()
)
// The same object on every render, as the preload API is.
const managedApi = vi.hoisted(() => ({ listPendingMigrations }))

vi.mock('@/runtime/hosts/installation/managed-knotportd-api-availability', () => ({
  getManagedKnotportdApi: () => managedApi
}))

const host: SshTarget = {
  id: 'host-a',
  label: 'Build box',
  host: 'build.example.test',
  port: 22,
  username: 'mara'
}

let warn: MockInstance<typeof console.warn>

beforeEach(() => {
  listTargets.mockReset()
  listPendingMigrations.mockReset()
  Reflect.set(window, 'api', { ssh: { listTargets } })
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function failedFirstRead() {
  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockRejectedValueOnce(new Error('service busy'))
  const view = renderHook(() => useManagedServerCatalog([], () => {}))
  await act(async () => {})
  expect(view.result.current.loadFailed).toBe(true)
  return view
}

it('stays busy until both lists answer when one is refused first, and joins a second press', async () => {
  const { result } = await failedFirstRead()
  const targets = Promise.withResolvers<SshTarget[]>()
  listTargets.mockReturnValueOnce(targets.promise)
  listPendingMigrations.mockRejectedValueOnce(new Error('service busy'))

  let first: Promise<void> | undefined
  let second: Promise<void> | undefined
  await act(async () => {
    first = result.current.reread.run()
    second = result.current.reread.run()
  })
  expect(second).toBe(first)
  expect(listTargets).toHaveBeenCalledTimes(2)
  expect(listPendingMigrations).toHaveBeenCalledTimes(2)
  expect(result.current.reread.busy).toBe(true)

  await act(async () => targets.resolve([host]))
  expect(result.current.reread.busy).toBe(false)
  expect(result.current.loadFailed).toBe(true)
  // Nothing from a read that failed half way is shown.
  expect(result.current.targets).toEqual([])
})

it('stays busy until the unfinished moves answer when the hosts are refused first', async () => {
  const { result } = await failedFirstRead()
  const moves = Promise.withResolvers<KnotportdManagedPendingMigrationRow[]>()
  listTargets.mockRejectedValueOnce(new Error('service busy'))
  listPendingMigrations.mockReturnValueOnce(moves.promise)

  await act(async () => {
    void result.current.reread.run()
  })
  expect(result.current.reread.busy).toBe(true)
  await act(async () => moves.resolve([]))
  expect(result.current.reread.busy).toBe(false)
  expect(result.current.loadFailed).toBe(true)
})

it('shows both lists once a read answers in full, and a later press reads again', async () => {
  const { result } = await failedFirstRead()
  listTargets.mockResolvedValueOnce([host])
  listPendingMigrations.mockResolvedValueOnce([])
  await act(async () => result.current.reread.run())
  expect(result.current.loadFailed).toBe(false)
  expect(result.current.targets).toEqual([host])

  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockResolvedValueOnce([])
  await act(async () => result.current.reread.run())
  expect(listTargets).toHaveBeenCalledTimes(3)
})

it('logs a failure once while it keeps failing, and again after a read has answered', async () => {
  const { result } = await failedFirstRead()
  expect(warn).toHaveBeenCalledTimes(1)
  listTargets.mockRejectedValueOnce(new Error('service busy'))
  listPendingMigrations.mockResolvedValueOnce([])
  await act(async () => result.current.reread.run())
  expect(warn).toHaveBeenCalledTimes(1)

  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockResolvedValueOnce([])
  await act(async () => result.current.reread.run())
  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockRejectedValueOnce(new Error('service busy'))
  await act(async () => result.current.reread.run())
  expect(warn).toHaveBeenCalledTimes(2)
})

it('says a refused refresh after both lists answered, keeps what they said and never rejects', async () => {
  listTargets.mockResolvedValueOnce([host])
  listPendingMigrations.mockResolvedValueOnce([])
  const { result } = renderHook(() => useManagedServerCatalog([], () => {}))
  await act(async () => {})
  expect(result.current.loadFailed).toBe(false)

  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockRejectedValueOnce(new Error('service busy'))
  await act(async () => {
    await expect(result.current.reload()).resolves.toBeUndefined()
  })
  expect(result.current.loadFailed).toBe(true)
  expect(result.current.targets).toEqual([host])
  expect(warn).toHaveBeenCalledTimes(1)

  listTargets.mockResolvedValueOnce([host])
  listPendingMigrations.mockResolvedValueOnce([])
  await act(async () => result.current.reload())
  expect(result.current.loadFailed).toBe(false)
})

it('keeps a newer answer when an older read of the lists fails after it', async () => {
  const older = Promise.withResolvers<KnotportdManagedPendingMigrationRow[]>()
  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockReturnValueOnce(older.promise)
  const { result } = renderHook(() => useManagedServerCatalog([], () => {}))
  listTargets.mockResolvedValueOnce([host])
  listPendingMigrations.mockResolvedValueOnce([])
  await act(async () => result.current.reload())
  expect(result.current.targets).toEqual([host])
  await act(async () => older.reject(new Error('service busy')))
  expect(result.current.loadFailed).toBe(false)
  expect(result.current.targets).toEqual([host])
})

it('says a failure when the newest read fails, even after an older one answered', async () => {
  const older = Promise.withResolvers<KnotportdManagedPendingMigrationRow[]>()
  listTargets.mockResolvedValueOnce([host])
  listPendingMigrations.mockReturnValueOnce(older.promise)
  const { result } = renderHook(() => useManagedServerCatalog([], () => {}))
  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockRejectedValueOnce(new Error('service busy'))
  await act(async () => result.current.reload())
  expect(result.current.loadFailed).toBe(true)
  await act(async () => older.resolve([]))
  expect(result.current.loadFailed).toBe(true)
  expect(result.current.targets).toEqual([])
})

it('is not known while the first read is out, known once it answers and not again after a refusal', async () => {
  const first = Promise.withResolvers<KnotportdManagedPendingMigrationRow[]>()
  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockReturnValueOnce(first.promise)
  const { result } = renderHook(() => useManagedServerCatalog([], () => {}))
  await act(async () => {})
  expect(result.current.known).toBe(false)
  expect(result.current.loadFailed).toBe(false)
  await act(async () => first.resolve([]))
  expect(result.current.known).toBe(true)

  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockRejectedValueOnce(new Error('service busy'))
  await act(async () => result.current.reload())
  expect(result.current.known).toBe(false)
  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockResolvedValueOnce([])
  await act(async () => result.current.reread.run())
  expect(result.current.known).toBe(true)
})

it('logs one failure for one failing streak, whatever an older read answers in between', async () => {
  const first = Promise.withResolvers<KnotportdManagedPendingMigrationRow[]>()
  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockReturnValueOnce(first.promise)
  const { result } = renderHook(() => useManagedServerCatalog([], () => {}))
  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockRejectedValueOnce(new Error('service busy'))
  await act(async () => result.current.reread.run())
  expect(warn).toHaveBeenCalledTimes(1)
  // The first read answers after the second was refused: it is not the newest, so it changes nothing.
  await act(async () => first.resolve([]))
  expect(result.current.loadFailed).toBe(true)
  expect(result.current.known).toBe(false)
  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockRejectedValueOnce(new Error('service busy'))
  await act(async () => result.current.reread.run())
  expect(warn).toHaveBeenCalledTimes(1)
})

it('leaves the log to the newest read when an older one is refused after it answered', async () => {
  const first = Promise.withResolvers<KnotportdManagedPendingMigrationRow[]>()
  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockReturnValueOnce(first.promise)
  const { result } = renderHook(() => useManagedServerCatalog([], () => {}))
  listTargets.mockResolvedValueOnce([host])
  listPendingMigrations.mockResolvedValueOnce([])
  await act(async () => result.current.reread.run())
  await act(async () => first.reject(new Error('service busy')))
  expect(warn).not.toHaveBeenCalled()
  expect(result.current.known).toBe(true)
  listTargets.mockResolvedValueOnce([])
  listPendingMigrations.mockRejectedValueOnce(new Error('service busy'))
  await act(async () => result.current.reload())
  expect(warn).toHaveBeenCalledTimes(1)
  expect(result.current.targets).toEqual([host])
})
