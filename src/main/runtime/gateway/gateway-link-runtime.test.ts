import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { KnotportRuntimeService } from '../knotport-runtime'
import {
  gatewayLinkRuntime,
  startGatewayLinkRuntime,
  stopGatewayLinkRuntime
} from './gateway-link-runtime'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
})

it('clears the entered address only when asked to on its own', async () => {
  const userDataPath = await mkdtemp(join(tmpdir(), 'gateway-link-runtime-'))
  cleanups.push(() => rm(userDataPath, { recursive: true, force: true, maxRetries: 3 }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: linking an address reads only the machine name.
  const runtime = { readMachineName: () => 'Computer' } as unknown as KnotportRuntimeService
  startGatewayLinkRuntime({
    runtime,
    userDataPath,
    standalone: false,
    gatewayId: async () => 'gateway',
    localEndpoint: () => null,
    maxPayload: 1024,
    changed: () => {},
    connectedPhones: () => 0
  })
  cleanups.push(() => stopGatewayLinkRuntime(runtime))
  const change = (params: Record<string, unknown>): Promise<unknown> =>
    gatewayLinkRuntime(runtime)!.admin('gateway.admin.linkPublic', { schemaVersion: 1, ...params })

  await change({ enabled: false, address: 'wss://gateway.example.com' })
  for (const params of [
    { enabled: true, clear: true },
    { enabled: false, clear: false },
    { enabled: false, clear: true, address: 'wss://gateway.example.com' },
    { enabled: false, clear: true, replace: true },
    { enabled: false, replace: true },
    { enabled: true, replace: true, address: 'wss://gateway.example.com' }
  ]) {
    await expect(change(params)).rejects.toThrow(/invalid/)
  }
  expect(await gatewayLinkRuntime(runtime)!.status()).toMatchObject({
    publicUrl: 'wss://gateway.example.com'
  })
  expect(await change({ enabled: false, clear: true })).toMatchObject({
    publicUrl: null,
    publicAccess: false
  })
  await expect(change({ enabled: true, replace: true })).rejects.toThrow(/address of a gateway/)
})
