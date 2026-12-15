import { expect, it, vi } from 'vitest'
import type { RuntimeClient } from '../runtime/client'
import { runComputerPermissions } from './computer-permissions-command'

vi.mock('../output/command-result-output', () => ({ printResult: vi.fn() }))

it.each([
  [false, 'computer.permissionsStatus', {}],
  [true, 'computer.permissions', { id: 'accessibility', openSetup: true, skipGranted: true }]
] as const)('uses the correct permission RPC with --open=%s', async (open, method, params) => {
  const call = vi.fn().mockResolvedValue({ result: { platform: 'darwin', permissions: [] } })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- This command only calls client.call.
  const client = { call } as unknown as RuntimeClient
  const flags = new Map<string, string | boolean>([['id', 'accessibility']])
  if (open) {
    flags.set('open', true)
  }

  await runComputerPermissions({ client, flags, cwd: '/', json: true })

  expect(call).toHaveBeenCalledExactlyOnceWith(method, params)
})
