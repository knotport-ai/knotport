import { afterEach, expect, it, vi } from 'vitest'
import type { RpcContext } from '../../core'
import { COMPUTER_METHODS } from './computer'

const { runProcess, listApps } = vi.hoisted(() => ({ runProcess: vi.fn(), listApps: vi.fn() }))
vi.mock('@knotport/process-host', () => ({ runProcess }))
vi.mock('../../../../computer/sidecar-transport/sidecar-client', () => ({
  callComputerSidecarListApps: listApps
}))
vi.mock('../../../../computer/macos-native/macos-native-provider-paths', () => ({
  resolveMacOSComputerUseAppPath: () => '/test/helper.app',
  resolveMacOSComputerUseExecutablePath: () => '/test/helper.app/helper'
}))

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
afterEach(() => {
  Object.defineProperty(process, 'platform', originalPlatform)
})

it('checks the profile before each sidecar call, including after a live opt-out', async () => {
  const method = COMPUTER_METHODS.find((entry) => entry.name === 'computer.listApps')!
  const settings: { agentComputerUseEnabled?: boolean } = {}
  // oxlint-disable-next-line typescript/consistent-type-assertions -- Only the profile settings read is exercised.
  const ctx = {
    runtime: { requireStore: () => ({ getSettings: () => settings }) }
  } as unknown as RpcContext
  await method.handler(method.params.parse({}), ctx)
  settings.agentComputerUseEnabled = false
  await expect(method.handler(method.params.parse({}), ctx)).rejects.toMatchObject({
    code: 'computer_use_disabled'
  })
  expect(listApps).toHaveBeenCalledTimes(1)
})

it('only invokes the silent helper mode for the status RPC when both permissions are missing', async () => {
  Object.defineProperty(process, 'platform', { ...originalPlatform, value: 'darwin' })
  runProcess.mockResolvedValue({
    code: 0,
    stdout: JSON.stringify({ accessibility: 'not-granted', screenshots: 'not-granted' })
  })
  const method = COMPUTER_METHODS.find((entry) => entry.name === 'computer.permissionsStatus')!
  // oxlint-disable-next-line typescript/consistent-type-assertions -- Status reads take no context.
  const result = await method.handler(method.params.parse({}), {} as RpcContext)
  expect(result.permissions.map((p) => p.status)).toEqual(['not-granted', 'not-granted'])
  expect(runProcess).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ args: ['--permission-status'] })
  )
})
