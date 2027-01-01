// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import type { PublicKnownRuntimeEnvironment } from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { useRuntimeEnvironmentCatalog } from './use-runtime-environment-catalog'

const initial = useAppStore.getState()
type Reply = {
  resolve: (rows: PublicKnownRuntimeEnvironment[]) => void
  reject: (error: Error) => void
}
let replies: Reply[] = []
let probes: { selector: string; resolve: (status: unknown) => void }[] = []

beforeEach(() => {
  replies = []
  probes = []
  useAppStore.setState({ readRuntimeHostStatusSnapshots: async () => {} })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('api', {
    ...window.api,
    runtimeEnvironments: {
      list: () =>
        new Promise<PublicKnownRuntimeEnvironment[]>((resolve, reject) => {
          replies.push({ resolve, reject })
        }),
      getStatus: ({ selector }: { selector: string }) =>
        new Promise((resolve) => {
          probes.push({ selector, resolve })
        })
    }
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useAppStore.setState(initial, true)
})

it('is not known while the first list read is out, known once it answers and not again after a refusal', async () => {
  const { result } = renderHook(useRuntimeEnvironmentCatalog)
  expect(result.current.known).toBe(false)
  expect(replies).toHaveLength(1)

  await act(async () => replies[0].resolve([]))
  expect(result.current.known).toBe(true)

  let reload: Promise<void> = Promise.resolve()
  act(() => {
    reload = result.current.loadEnvironments()
  })
  await act(async () => {
    replies[1].reject(new Error('refused'))
    await reload
  })
  expect(result.current.known).toBe(false)
  expect(result.current.loadFailed).toBe(true)

  act(() => {
    reload = result.current.loadEnvironments()
  })
  await act(async () => {
    replies[2].resolve([])
    await reload
  })
  expect(result.current.known).toBe(true)
})

/** Starts a second read while the mount read is still out. */
async function twoReads() {
  const hook = renderHook(useRuntimeEnvironmentCatalog)
  let reload: Promise<void> = Promise.resolve()
  act(() => {
    reload = hook.result.current.loadEnvironments()
  })
  expect(replies).toHaveLength(2)
  return { ...hook, reload: () => reload }
}

it('keeps a newer refusal when the older read answers after it', async () => {
  const { result, reload } = await twoReads()
  const stored = useAppStore.getState().runtimeEnvironments
  await act(async () => {
    replies[1].reject(new Error('refused'))
    await reload()
  })
  expect(result.current).toMatchObject({ known: false, loadFailed: true, isLoading: false })
  expect(console.error).toHaveBeenCalledTimes(1)

  await act(async () => replies[0].resolve([publicRuntimeEnvironment({ id: 'env-old' })]))
  expect(result.current).toMatchObject({ known: false, loadFailed: true, isLoading: false })
  // The store keeps the order answers land in; the screen keeps the newer refusal.
  expect(useAppStore.getState().runtimeEnvironments).not.toBe(stored)
  expect(result.current.detailsByEnvironmentId).toEqual({})
  expect(probes).toHaveLength(0)
})

it('no longer knows the list when an older answer lands after a newer one', async () => {
  const { result, reload } = await twoReads()
  await act(async () => {
    replies[1].resolve([])
    await reload()
  })
  expect(result.current).toMatchObject({ known: true, loadFailed: false })

  await act(async () => replies[0].resolve([publicRuntimeEnvironment({ id: 'env-old' })]))
  expect(result.current).toMatchObject({ known: false, loadFailed: false, isLoading: false })
  expect(console.error).not.toHaveBeenCalled()
  expect(probes).toHaveLength(0)
})

it('keeps a newer empty answer when the older read is refused after it', async () => {
  const { result, reload } = await twoReads()
  await act(async () => {
    replies[1].resolve([])
    await reload()
  })
  expect(result.current).toMatchObject({ known: true, loadFailed: false, isLoading: false })

  await act(async () => replies[0].reject(new Error('refused')))
  expect(result.current).toMatchObject({ known: true, loadFailed: false, isLoading: false })
  expect(console.error).not.toHaveBeenCalled()
})

it('stays loading while the newer read is out, whatever the older one does', async () => {
  const { result } = await twoReads()
  expect(result.current.isLoading).toBe(true)
  await act(async () => replies[0].resolve([]))
  expect(result.current).toMatchObject({ known: false, isLoading: true })
  await act(async () => replies[1].resolve([]))
  expect(result.current).toMatchObject({ known: true, isLoading: false })
})

it('drops a status from an older read that lands after a newer read started', async () => {
  const { result } = renderHook(useRuntimeEnvironmentCatalog)
  await act(async () => replies[0].resolve([publicRuntimeEnvironment({ id: 'env-1' })]))
  expect(probes.map((probe) => probe.selector)).toEqual(['env-1'])
  expect(result.current.detailsByEnvironmentId['env-1']?.status).toBe('loading')

  act(() => {
    void result.current.loadEnvironments()
  })
  await act(async () => probes[0].resolve({ ok: true, result: { remoteControl: null } }))
  expect(result.current.detailsByEnvironmentId['env-1']?.status).toBe('loading')
})

it('knows there are no WSL hosts only once this page’s newest answer lists none', async () => {
  const { result } = renderHook(useRuntimeEnvironmentCatalog)
  const ubuntu = publicRuntimeEnvironment({
    id: 'wsl-ubuntu',
    knotportdDeployment: { kind: 'wsl', distro: 'Ubuntu', localPort: 7001, remotePort: 7002 }
  })
  await act(async () => replies[0].resolve([ubuntu]))
  expect(result.current).toMatchObject({ known: true, wslHostsKnown: false })

  let reload: Promise<void> = Promise.resolve()
  act(() => {
    reload = result.current.loadEnvironments()
  })
  await act(async () => {
    replies[1].resolve([])
    await reload
  })
  expect(result.current).toMatchObject({ known: true, wslHostsKnown: true })
})
