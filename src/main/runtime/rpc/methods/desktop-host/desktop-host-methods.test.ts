import { afterEach, describe, expect, it } from 'vitest'
import { eraseRpcMethods } from '../../core'
import { denyRpcMethodForCaller } from '../../callers/rpc-caller-scope'
import {
  DesktopIpcHost,
  installDesktopIpcHost
} from '../../../../knotportd/desktop-host/desktop-ipc-host'
import { DESKTOP_HOST_METHODS } from './desktop-host-methods'

const methods = eraseRpcMethods(DESKTOP_HOST_METHODS)
const invoke = methods.find((method) => method.name === 'desktopHost.invoke')!

// The desktop contract runs Electron-main-equivalent handlers, so only the local window may reach it.
describe('desktop host RPC boundary', () => {
  afterEach(() => installDesktopIpcHost(null))

  it('refuses every desktopHost method to paired clients without the desktop-control grant', () => {
    for (const method of methods) {
      expect(method.permission).toBe('desktop-control')
      expect(
        denyRpcMethodForCaller(
          { kind: 'runtime-paired', grants: [] },
          method.name,
          method.permission,
          method.share
        )
      ).not.toBeNull()
      expect(
        denyRpcMethodForCaller({ kind: 'mobile' }, method.name, method.permission, method.share)
      ).not.toBeNull()
      expect(
        denyRpcMethodForCaller(
          { kind: 'runtime-paired', grants: ['desktop-control'] },
          method.name,
          method.permission,
          method.share
        )
      ).toBeNull()
    }
  })

  it('answers nothing when knotportd does not back a local desktop window', async () => {
    await expect(
      invoke.handler(
        { channel: 'knotportProfiles:authStatus', args: [] },
        {} as never,
        undefined as never
      )
    ).rejects.toThrow('desktop_host_unavailable')
  })

  it('dispatches registered and lazily loaded channels with their arguments', async () => {
    const host = new DesktopIpcHost()
    host.handle('echo:now', (_event, value: unknown) => ({ value }))
    host.handleLazy(['echo:lazy'], async (ipc) => {
      ipc.handle('echo:lazy', (_event, a: unknown, b: unknown) => [a, b])
    })
    installDesktopIpcHost(host)
    await expect(
      invoke.handler({ channel: 'echo:now', args: [1] }, {} as never, undefined as never)
    ).resolves.toEqual({
      value: 1
    })
    await expect(
      invoke.handler({ channel: 'echo:lazy', args: ['a', 'b'] }, {} as never, undefined as never)
    ).resolves.toEqual(['a', 'b'])
    await expect(
      invoke.handler({ channel: 'echo:missing', args: [] }, {} as never, undefined as never)
    ).rejects.toThrow('desktop_host_channel_unavailable:echo:missing')
  })
})
