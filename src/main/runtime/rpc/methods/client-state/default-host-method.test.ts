import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import type { RpcContext } from '../../core'
import { CLIENT_UI_METHODS } from './client-ui'

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test', isPackaged: false },
  safeStorage: { isEncryptionAvailable: () => false }
}))

it('settings.getDefaultHost reports the host new projects open on, with no parameters', () => {
  const method = CLIENT_UI_METHODS.find((entry) => entry.name === 'settings.getDefaultHost')!
  expect(method).toMatchObject({ permission: 'workspace', share: 'not-shared', params: null })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the found method takes no parameters and reads only the runtime's default host
  const handler = method.handler as unknown as (params: undefined, context: RpcContext) => unknown
  const answer = (hostId: string): unknown =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only `runtime.getClientDefaultScopeHost`
    handler(undefined, { runtime: { getClientDefaultScopeHost: () => hostId } } as never)
  expect(answer('runtime:mac-studio')).toEqual({ hostId: 'runtime:mac-studio' })
  expect(answer('local')).toEqual({ hostId: 'local' })
})
