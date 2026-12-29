// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { KnotportUninstallPlan } from '../../../../../../shared/uninstall/knotport-uninstall-types'
import { useKnotportUninstall } from './use-knotport-uninstall'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const plan: KnotportUninstallPlan = {
  installKind: 'mac-app',
  agents: [],
  cliCommand: null,
  backgroundService: null,
  hookScripts: null,
  hosts: [],
  terminalDaemon: null,
  removeAppCommand: null,
  appPath: null,
  otherKnotportBuildName: null
}

it('remembers the last plan to show, but never removes anything by it', async () => {
  const runStep = vi.fn(async () => plan)
  const getPlan = vi.fn<() => Promise<KnotportUninstallPlan>>().mockResolvedValueOnce(plan)
  vi.stubGlobal('api', { knotportUninstall: { getPlan, runStep } })
  const first = renderHook(() => useKnotportUninstall())
  await waitFor(() => expect(first.result.current.plan).toBe(plan))
  first.unmount()

  getPlan.mockReturnValueOnce(new Promise(() => {}))
  const { result } = renderHook(() => useKnotportUninstall())
  expect(result.current.lastPlan).toBe(plan)
  expect(result.current.plan).toBeNull()
  act(() => result.current.start())
  expect(result.current.phase).toBe('idle')
  expect(runStep).not.toHaveBeenCalled()
})
