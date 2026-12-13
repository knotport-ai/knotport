import '../../runtime/rpc/dispatch/testing/unused-default-rpc-methods.test-fixture'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { defineMethod } from '../../runtime/rpc/core'
import { DESKTOP_HOST_METHODS } from '../../runtime/rpc/methods/desktop-host/desktop-host-methods'
import { KnotportRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { publishHostDescriptor } from '../../runtime/hosts/platform-probe/host-descriptor'
import {
  _setDesktopOwnerCommandSignerForTests,
  OwnerCommandSigner
} from '../../security/owner-command-signer'
import { connectFixtureMacLocalRuntime } from './mac-local-runtime-connection.test-fixture'
import {
  closeCanonicalDesktopHost,
  createCanonicalDesktopHost,
  invalidateCanonicalDesktopHost
} from '../../core-desktop/canonical-desktop-host'

it.skipIf(process.platform !== 'darwin')(
  'cold-starts one original owner and attaches two pinned clients through its private socket',
  async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'kp-local-owner-'))
    const signer = new OwnerCommandSigner({
      filePath: join(userDataPath, 'fixture.ed25519'),
      secretStore: {
        isEncryptionAvailable: () => true,
        encryptString: (value) => Buffer.from(value),
        decryptString: (value) => value.toString()
      }
    })
    const runtime = new KnotportRuntimeService()
    const server = new KnotportRuntimeRpcServer({
      userDataPath,
      runtime,
      methods: [
        ...DESKTOP_HOST_METHODS,
        defineMethod({
          name: 'fixture.read',
          permission: 'workspace',
          share: 'not-shared',
          params: null,
          handler: () => ['local-bot-1', 'local-bot-2', 'local-bot-3', 'local-bot-4', 'local-bot-5']
        })
      ]
    })
    let session = { account: 'A' }
    const accounts = { currentAccountSession: () => session }
    const host = createCanonicalDesktopHost(accounts)
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    host.handle('chat:snapshot', async (_event, hold: boolean) => {
      const account = session.account
      if (hold) {
        entered.resolve()
        await release.promise
      }
      return { account, marker: `private-${account}` }
    })
    try {
      await signer.ensurePersisted()
      const pinnedHostKey = signer.getOrCreateBotHostKeyId()
      await signer.requireBotHostKey(pinnedHostKey)
      _setDesktopOwnerCommandSignerForTests(signer)
      let starts = 0
      const connect = (pin = pinnedHostKey) =>
        connectFixtureMacLocalRuntime({
          originalUserDataPath: userDataPath,
          pinnedHostKey: pin,
          startOriginalOwner: async () => {
            starts++
            await server.start()
            publishHostDescriptor(runtime.getRuntimeId(), { installationId: 'fixture-store' })
          }
        })
      const first = await connect()
      const second = await connect()
      expect(first.runtimeId).toBe(runtime.getRuntimeId())
      expect(second.runtimeId).toBe(first.runtimeId)
      expect(starts).toBe(1)
      for (const result of await Promise.all([
        first.call('fixture.read'),
        second.call('fixture.read')
      ])) {
        expect(result).toMatchObject({
          ok: true,
          result: ['local-bot-1', 'local-bot-2', 'local-bot-3', 'local-bot-4', 'local-bot-5']
        })
      }
      const delayed = first.call('desktopHost.localInvoke', {
        channel: 'chat:snapshot',
        accountId: 'A',
        args: [true]
      })
      await entered.promise
      const watch = first.call('desktopHost.localWatch', { after: 0, accountId: 'A' })
      session = { account: 'B' }
      invalidateCanonicalDesktopHost(accounts)
      expect(await watch).toMatchObject({ ok: false })
      expect(
        await second.call('desktopHost.localWatch', { after: -1, accountId: 'B' })
      ).toMatchObject({ ok: true, result: { revision: 1 } })
      expect(
        await first.call('desktopHost.localInvoke', { channel: 'chat:snapshot', accountId: 'A' })
      ).toMatchObject({ ok: false })
      expect(
        await second.call('desktopHost.localInvoke', { channel: 'chat:snapshot', accountId: 'B' })
      ).toMatchObject({ ok: true, result: { marker: 'private-B' } })
      session = { account: 'A' }
      invalidateCanonicalDesktopHost(accounts)
      release.resolve()
      expect(await delayed).toMatchObject({ ok: false })
      expect(
        await first.call('desktopHost.localInvoke', { channel: 'chat:snapshot', accountId: 'A' })
      ).toMatchObject({ ok: true, result: { marker: 'private-A' } })
      const wrongPin = (pinnedHostKey.startsWith('A') ? 'B' : 'A') + pinnedHostKey.slice(1)
      await expect(connect(wrongPin)).rejects.toThrow('could not prove it is the original owner')
      expect(starts).toBe(1)
    } finally {
      release.resolve()
      closeCanonicalDesktopHost(accounts)
      await server.stop()
      publishHostDescriptor(runtime.getRuntimeId(), null)
      _setDesktopOwnerCommandSignerForTests(null)
      rmSync(userDataPath, { recursive: true, force: true })
    }
  }
)
